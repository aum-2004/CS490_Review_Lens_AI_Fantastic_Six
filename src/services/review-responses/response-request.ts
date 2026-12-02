import { z } from "zod";
import type { ResponseStatus } from "@/types/review-response";
import { RESPONSE_TEXT_MESSAGES, validateResponseText } from "./response-text";

/**
 * S3-G-003: reads and checks the JSON bodies of POST (create) and PATCH (edit text or status).
 * Everything here runs after authentication and the ownership check, and before the database.
 */

/** 64 KiB of raw body bytes. A 4,000 code point response fits even with every character escaped. */
export const MAX_RESPONSE_BODY_BYTES = 64 * 1024;

export type ResponseRequestFailure = {
  code: "INVALID_REQUEST" | "INVALID_RESPONSE_TEXT" | "INVALID_RESPONSE_STATUS";
  message: string;
  fieldErrors?: Record<string, string>;
};

type Parsed<T> = { ok: true; value: T } | { ok: false; failure: ResponseRequestFailure };

const invalidRequest = (message: string): Parsed<never> => ({
  ok: false,
  failure: { code: "INVALID_REQUEST", message },
});

/**
 * The body as JSON, or a failure. Requires `application/json`, counts the actual bytes while
 * streaming (Content-Length may be absent or wrong) and stops reading past the limit, and decodes
 * strictly: invalid UTF-8 is rejected, never replaced.
 */
export async function readResponseJson(request: Request): Promise<Parsed<unknown>> {
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") return invalidRequest("Send the response as JSON.");

  const tooLarge = () => invalidRequest("The request is too large.");
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BODY_BYTES) return tooLarge();
  if (!request.body) return invalidRequest("Send the response as JSON.");

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
  } catch {
    return invalidRequest("Send the response as valid JSON.");
  }
}

function textFailure(
  value: unknown,
): { ok: true; text: string } | { ok: false; failure: ResponseRequestFailure } {
  const result = validateResponseText(value);
  if (result.ok) return result;
  const message = RESPONSE_TEXT_MESSAGES[result.reason];
  return {
    ok: false,
    failure: { code: "INVALID_RESPONSE_TEXT", message, fieldErrors: { responseText: message } },
  };
}

// Strict: unknown keys, null, arrays and wrong types are all rejected. Owner and target ids are
// never accepted from the body (G-BR-002): the target is the URL's, after the ownership check.
const createSchema = z.strictObject({ reviewId: z.string(), responseText: z.string() });
const textChangeSchema = z.strictObject({ responseText: z.string() });
const statusChangeSchema = z.strictObject({ status: z.string() });
const STATUSES: readonly ResponseStatus[] = ["draft", "ready_to_post", "manually_posted"];

/** POST body: exactly `{reviewId, responseText}`. The text comes back normalized. */
export function parseCreateResponse(
  body: unknown,
): Parsed<{ reviewId: string; responseText: string }> {
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return invalidRequest("Send exactly a reviewId and responseText.");
  const text = textFailure(parsed.data.responseText);
  if (!text.ok) return text;
  return { ok: true, value: { reviewId: parsed.data.reviewId, responseText: text.text } };
}

/** PATCH body: exactly `{responseText}` or exactly `{status}`; never both, never neither. */
export function parseUpdateResponse(
  body: unknown,
): Parsed<{ responseText: string } | { status: ResponseStatus }> {
  const textChange = textChangeSchema.safeParse(body);
  if (textChange.success) {
    const text = textFailure(textChange.data.responseText);
    return text.ok ? { ok: true, value: { responseText: text.text } } : text;
  }
  const statusChange = statusChangeSchema.safeParse(body);
  if (!statusChange.success) {
    return invalidRequest("Send exactly one of responseText or status.");
  }
  const status = statusChange.data.status as ResponseStatus;
  if (!STATUSES.includes(status)) {
    const message = "Choose draft, ready to post or manually posted.";
    return {
      ok: false,
      failure: { code: "INVALID_RESPONSE_STATUS", message, fieldErrors: { status: message } },
    };
  }
  return { ok: true, value: { status } };
}
