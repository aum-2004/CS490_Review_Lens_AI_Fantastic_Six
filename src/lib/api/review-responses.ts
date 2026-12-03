import type {
  CreateReviewResponseInput,
  ResponseStatus,
  ReviewResponse,
  ReviewResponseError as ReviewResponseErrorContract,
  UpdateReviewResponseInput,
} from "@/types/review-response";

const MAX_RESPONSE_BYTES = 2_097_152;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|\+00:00)$/;
const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const RESPONSE_KEYS = [
  "id",
  "analysisTargetId",
  "reviewId",
  "responseText",
  "status",
  "createdAt",
  "updatedAt",
] as const;
const STATUSES = new Set<ResponseStatus>(["draft", "ready_to_post", "manually_posted"]);
const WHITESPACE =
  "\\u0009-\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF";
const EDGE_WHITESPACE = new RegExp(`^[${WHITESPACE}]+|[${WHITESPACE}]+$`, "gu");
const INVISIBLE_ONLY = new RegExp(`^[${WHITESPACE}\\u200B\\u200C\\u200D\\u2060]*$`, "u");
const INVALID_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u;

type ErrorCode = ReviewResponseErrorContract["code"];

export class ReviewResponseError extends Error implements ReviewResponseErrorContract {
  readonly name = "ReviewResponseError";

  constructor(
    public readonly code: ErrorCode,
    public readonly status: number | null,
    message: string,
  ) {
    super(message);
  }
}

type CursorValue = {
  encoded: string;
  targetId: string;
  createdAt: string;
  id: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  const expected = new Set(keys);
  return actual.length === keys.length && actual.every((key) => expected.has(key));
}

function isCanonicalUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function timestampSortKey(value: string): string | null {
  const match = TIMESTAMP_PATTERN.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, fraction = "", zone] = match;
  const yearNumber = Number(year);
  const monthNumber = Number(month);
  const dayNumber = Number(day);
  const hourNumber = Number(hour);
  const minuteNumber = Number(minute);
  const secondNumber = Number(second);
  if (hourNumber > 23 || minuteNumber > 59 || secondNumber > 59) return null;
  const date = new Date(Date.UTC(yearNumber, monthNumber - 1, dayNumber));
  if (
    date.getUTCFullYear() !== yearNumber ||
    date.getUTCMonth() + 1 !== monthNumber ||
    date.getUTCDate() !== dayNumber
  ) {
    return null;
  }
  return `${year}-${month}-${day}T${hour}:${minute}:${second}.${fraction.padEnd(6, "0")}${
    zone === "+00:00" ? "Z" : zone
  }`;
}

function hasUnpairedSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function normalizedResponseText(value: unknown): string | null {
  if (typeof value !== "string" || hasUnpairedSurrogate(value) || INVALID_CONTROL.test(value)) {
    return null;
  }
  const normalized = value.replace(EDGE_WHITESPACE, "");
  const length = Array.from(normalized).length;
  if (length < 1 || length > 4_000 || INVISIBLE_ONLY.test(normalized)) return null;
  return normalized;
}

function compareTuple(
  left: Pick<ReviewResponse, "createdAt" | "id">,
  right: Pick<ReviewResponse, "createdAt" | "id">,
): number {
  const leftTimestamp = timestampSortKey(left.createdAt)!;
  const rightTimestamp = timestampSortKey(right.createdAt)!;
  if (leftTimestamp !== rightTimestamp) return leftTimestamp < rightTimestamp ? -1 : 1;
  return left.id === right.id ? 0 : left.id < right.id ? -1 : 1;
}

function parseResponse(value: unknown, targetId: string): ReviewResponse | null {
  if (!isRecord(value) || !hasExactKeys(value, RESPONSE_KEYS)) return null;
  if (
    !isCanonicalUuid(value.id) ||
    value.analysisTargetId !== targetId ||
    !isCanonicalUuid(value.reviewId) ||
    typeof value.responseText !== "string" ||
    normalizedResponseText(value.responseText) !== value.responseText ||
    typeof value.status !== "string" ||
    !STATUSES.has(value.status as ResponseStatus) ||
    typeof value.createdAt !== "string" ||
    timestampSortKey(value.createdAt) === null ||
    typeof value.updatedAt !== "string" ||
    timestampSortKey(value.updatedAt) === null
  ) {
    return null;
  }
  return value as ReviewResponse;
}

function decodeBase64Url(value: string): string | null {
  try {
    const padded =
      value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

function parseCursor(value: unknown, targetId: string): CursorValue | null {
  if (typeof value !== "string" || !CURSOR_PATTERN.test(value)) return null;
  const decoded = decodeBase64Url(value);
  if (decoded === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return null;
  }
  if (
    !isRecord(parsed) ||
    !hasExactKeys(parsed, ["v", "targetId", "createdAt", "id"]) ||
    parsed.v !== 1 ||
    parsed.targetId !== targetId ||
    typeof parsed.createdAt !== "string" ||
    timestampSortKey(parsed.createdAt) === null ||
    !isCanonicalUuid(parsed.id)
  ) {
    return null;
  }
  const canonical = JSON.stringify({
    v: 1,
    targetId: parsed.targetId,
    createdAt: parsed.createdAt,
    id: parsed.id,
  });
  const encoded = encodeBase64Url(canonical);
  if (encoded !== value) return null;
  return {
    encoded: value,
    targetId,
    createdAt: parsed.createdAt,
    id: parsed.id,
  };
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null && Number(contentLength) > MAX_RESPONSE_BYTES) throw new Error();
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) throw new Error();
    return JSON.parse(text);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    byteLength += value.byteLength;
    if (byteLength > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

function rethrowAbort(error: unknown, signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("The request was aborted.", "AbortError");
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  ) {
    throw error;
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("The request was aborted.", "AbortError");
  }
}

function safeError(code: ErrorCode, status: number | null): ReviewResponseError {
  const messages: Record<ErrorCode, string> = {
    AUTHENTICATION_REQUIRED: "Your session has ended. Please sign in again.",
    TARGET_NOT_FOUND: "This analysis is no longer available to your account.",
    REVIEW_NOT_FOUND: "This review is no longer available.",
    RESPONSE_NOT_FOUND: "This saved response is no longer available.",
    RESPONSE_EXISTS: "This review already has a saved response. Refresh and try again.",
    INVALID_CURSOR: "Review responses changed while loading. Refresh and try again.",
    VALIDATION_ERROR: "Check the response details and try again.",
    NETWORK_ERROR: "We couldn't reach ReviewLens. Check your connection and try again.",
    UNEXPECTED_ERROR: "ReviewLens returned an unexpected response. Please try again.",
  };
  return new ReviewResponseError(code, status, messages[code]);
}

async function throwHttpError(response: Response, signal?: AbortSignal): Promise<never> {
  let payload: unknown;
  try {
    payload = await readBoundedJson(response);
    throwIfAborted(signal);
  } catch (error) {
    rethrowAbort(error, signal);
    throw safeError("UNEXPECTED_ERROR", response.status);
  }
  if (
    !isRecord(payload) ||
    !hasExactKeys(payload, ["success", "error"]) ||
    payload.success !== false ||
    !isRecord(payload.error) ||
    !hasExactKeys(
      payload.error,
      Object.hasOwn(payload.error, "fieldErrors")
        ? ["code", "message", "fieldErrors"]
        : ["code", "message"],
    ) ||
    typeof payload.error.code !== "string" ||
    typeof payload.error.message !== "string" ||
    (Object.hasOwn(payload.error, "fieldErrors") &&
      (!isRecord(payload.error.fieldErrors) ||
        !Object.values(payload.error.fieldErrors).every((value) => typeof value === "string")))
  ) {
    throw safeError("UNEXPECTED_ERROR", response.status);
  }
  const serverCode = payload.error.code;
  if (response.status === 401) throw safeError("AUTHENTICATION_REQUIRED", response.status);
  if (
    response.status === 404 &&
    ["TARGET_NOT_FOUND", "REVIEW_NOT_FOUND", "RESPONSE_NOT_FOUND"].includes(serverCode)
  ) {
    throw safeError(serverCode as ErrorCode, response.status);
  }
  if (response.status === 409 && serverCode === "RESPONSE_EXISTS") {
    throw safeError("RESPONSE_EXISTS", response.status);
  }
  if (response.status === 400) {
    throw safeError(serverCode === "INVALID_CURSOR" ? "INVALID_CURSOR" : "VALIDATION_ERROR", 400);
  }
  throw safeError("UNEXPECTED_ERROR", response.status);
}

async function request(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  try {
    const response = await fetch(url, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
      signal,
    });
    throwIfAborted(signal);
    return response;
  } catch (error) {
    rethrowAbort(error, signal);
    throw safeError("NETWORK_ERROR", null);
  }
}

function assertCanonicalUuid(value: unknown): asserts value is string {
  if (!isCanonicalUuid(value)) throw safeError("VALIDATION_ERROR", null);
}

function responseBase(targetId: string): string {
  assertCanonicalUuid(targetId);
  return `/api/analysis-targets/${encodeURIComponent(targetId)}/review-responses`;
}

function parseMutationEnvelope(
  payload: unknown,
  targetId: string,
  expected: { responseId?: string; reviewId?: string },
): ReviewResponse | null {
  if (
    !isRecord(payload) ||
    !hasExactKeys(payload, ["success", "data"]) ||
    payload.success !== true
  ) {
    return null;
  }
  const data = payload.data;
  if (
    !isRecord(data) ||
    !hasExactKeys(data, ["targetId", "response"]) ||
    data.targetId !== targetId
  ) {
    return null;
  }
  const parsed = parseResponse(data.response, targetId);
  if (
    !parsed ||
    (expected.responseId !== undefined && parsed.id !== expected.responseId) ||
    (expected.reviewId !== undefined && parsed.reviewId !== expected.reviewId)
  ) {
    return null;
  }
  return parsed;
}

async function parseSuccessfulJson(response: Response, signal?: AbortSignal): Promise<unknown> {
  try {
    const payload = await readBoundedJson(response);
    throwIfAborted(signal);
    return payload;
  } catch (error) {
    rethrowAbort(error, signal);
    throw safeError("UNEXPECTED_ERROR", response.status);
  }
}

export async function loadReviewResponses(
  targetId: string,
  signal?: AbortSignal,
): Promise<ReviewResponse[]> {
  const base = responseBase(targetId);
  const responses: ReviewResponse[] = [];
  const responseIds = new Set<string>();
  const reviewIds = new Set<string>();
  const seenCursors = new Set<string>();
  let requestedCursor: CursorValue | null = null;

  while (true) {
    if (signal?.aborted)
      throw signal.reason ?? new DOMException("The request was aborted.", "AbortError");
    const url = requestedCursor
      ? `${base}?cursor=${encodeURIComponent(requestedCursor.encoded)}`
      : base;
    const response = await request(url, { method: "GET" }, signal);
    if (!response.ok) await throwHttpError(response, signal);
    if (response.status !== 200) throw safeError("UNEXPECTED_ERROR", response.status);
    const payload = await parseSuccessfulJson(response, signal);
    if (
      !isRecord(payload) ||
      !hasExactKeys(payload, ["success", "data"]) ||
      payload.success !== true
    ) {
      throw safeError("UNEXPECTED_ERROR", response.status);
    }
    const data = payload.data;
    if (
      !isRecord(data) ||
      !hasExactKeys(data, ["targetId", "responses", "nextCursor"]) ||
      data.targetId !== targetId ||
      !Array.isArray(data.responses) ||
      data.responses.length > 100
    ) {
      throw safeError("UNEXPECTED_ERROR", response.status);
    }

    const page: ReviewResponse[] = [];
    for (const value of data.responses) {
      const parsed = parseResponse(value, targetId);
      const previous = page.at(-1) ?? responses.at(-1) ?? requestedCursor;
      if (
        !parsed ||
        (previous !== null && previous !== undefined && compareTuple(previous, parsed) >= 0) ||
        responseIds.has(parsed.id) ||
        reviewIds.has(parsed.reviewId)
      ) {
        throw safeError("UNEXPECTED_ERROR", response.status);
      }
      responseIds.add(parsed.id);
      reviewIds.add(parsed.reviewId);
      page.push(parsed);
    }

    if (data.nextCursor === null) {
      responses.push(...page);
      throwIfAborted(signal);
      return responses;
    }
    const nextCursor = parseCursor(data.nextCursor, targetId);
    const last = page.at(-1);
    if (
      !nextCursor ||
      !last ||
      nextCursor.createdAt !== last.createdAt ||
      nextCursor.id !== last.id ||
      seenCursors.has(nextCursor.encoded) ||
      (requestedCursor !== null && compareTuple(requestedCursor, nextCursor) >= 0)
    ) {
      throw safeError("UNEXPECTED_ERROR", response.status);
    }
    seenCursors.add(nextCursor.encoded);
    responses.push(...page);
    requestedCursor = nextCursor;
  }
}

export async function createReviewResponse(
  targetId: string,
  input: CreateReviewResponseInput,
  signal?: AbortSignal,
): Promise<ReviewResponse> {
  assertCanonicalUuid(input?.reviewId);
  if (normalizedResponseText(input?.responseText) === null)
    throw safeError("VALIDATION_ERROR", null);
  const response = await request(
    responseBase(targetId),
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reviewId: input.reviewId, responseText: input.responseText }),
    },
    signal,
  );
  if (!response.ok) await throwHttpError(response, signal);
  if (response.status !== 201) throw safeError("UNEXPECTED_ERROR", response.status);
  const parsed = parseMutationEnvelope(await parseSuccessfulJson(response, signal), targetId, {
    reviewId: input.reviewId,
  });
  if (!parsed || parsed.status !== "draft") throw safeError("UNEXPECTED_ERROR", response.status);
  return parsed;
}

export async function updateReviewResponse(
  targetId: string,
  responseId: string,
  input: UpdateReviewResponseInput,
  signal?: AbortSignal,
): Promise<ReviewResponse> {
  assertCanonicalUuid(responseId);
  if (!isRecord(input)) throw safeError("VALIDATION_ERROR", null);
  const keys = Object.keys(input);
  if (
    keys.length !== 1 ||
    (keys[0] === "responseText" && normalizedResponseText(input.responseText) === null) ||
    (keys[0] === "status" &&
      (typeof input.status !== "string" || !STATUSES.has(input.status as ResponseStatus))) ||
    (keys[0] !== "responseText" && keys[0] !== "status")
  ) {
    throw safeError("VALIDATION_ERROR", null);
  }
  const response = await request(
    `${responseBase(targetId)}/${encodeURIComponent(responseId)}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
    signal,
  );
  if (!response.ok) await throwHttpError(response, signal);
  if (response.status !== 200) throw safeError("UNEXPECTED_ERROR", response.status);
  const parsed = parseMutationEnvelope(await parseSuccessfulJson(response, signal), targetId, {
    responseId,
  });
  if (!parsed) throw safeError("UNEXPECTED_ERROR", response.status);
  return parsed;
}

export async function deleteReviewResponse(
  targetId: string,
  responseId: string,
  signal?: AbortSignal,
): Promise<void> {
  assertCanonicalUuid(responseId);
  const response = await request(
    `${responseBase(targetId)}/${encodeURIComponent(responseId)}`,
    { method: "DELETE" },
    signal,
  );
  if (!response.ok) await throwHttpError(response, signal);
  if (response.status !== 200) throw safeError("UNEXPECTED_ERROR", response.status);
  const payload = await parseSuccessfulJson(response, signal);
  if (
    !isRecord(payload) ||
    !hasExactKeys(payload, ["success", "data"]) ||
    payload.success !== true ||
    !isRecord(payload.data) ||
    !hasExactKeys(payload.data, ["targetId", "responseId"]) ||
    payload.data.targetId !== targetId ||
    payload.data.responseId !== responseId
  ) {
    throw safeError("UNEXPECTED_ERROR", response.status);
  }
}
