/**
 * S3-G-003: the server side of the Feature G response-text rules (G-BR-005), applied in the
 * contract's order. The database trigger from S3-G-001 applies the same rules again, so a value this
 * accepts is stored as returned here, and a value this rejects is never sent.
 *
 * Deliberately separate from `src/services/reviews/storable-text.ts`, which removes NUL and repairs
 * lone surrogates: response text is rejected, never silently changed, except for trimming.
 */

export const MAX_RESPONSE_TEXT_CODE_POINTS = 4_000;

/**
 * The shared whitespace set, as an explicit list rather than `String.prototype.trim()` (the contract
 * allows `trim()` only while tests prove it matches; tests prove this list matches both).
 */
export const RESPONSE_WHITESPACE = [
  "\u0009",
  "\u000A",
  "\u000B",
  "\u000C",
  "\u000D",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  "　",
  "﻿",
] as const;

/** Format invisibles that do not count as content on their own (step 5). */
const FORMAT_INVISIBLES = ["​", "‌", "‍", "⁠", "﻿"] as const;

const WHITESPACE = new Set<string>(RESPONSE_WHITESPACE);
const BLANK = new Set<string>([...RESPONSE_WHITESPACE, ...FORMAT_INVISIBLES]);

/** Step 2: NUL, U+0001–U+001F except TAB/LF/CR, and U+007F–U+009F. */
const DISALLOWED_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u;

export type ResponseTextFailure =
  "NOT_A_STRING" | "INVALID_CHARACTERS" | "TOO_SHORT" | "TOO_LONG" | "NO_VISIBLE_CONTENT";

export type ResponseTextResult =
  { ok: true; text: string } | { ok: false; reason: ResponseTextFailure };

function hasUnpairedSurrogate(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1; // A valid pair.
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** Step 3: removes leading and trailing code points in the shared whitespace set only. */
export function trimResponseWhitespace(value: string) {
  const codePoints = Array.from(value);
  let start = 0;
  let end = codePoints.length;
  while (start < end && WHITESPACE.has(codePoints[start])) start += 1;
  while (end > start && WHITESPACE.has(codePoints[end - 1])) end -= 1;
  return codePoints.slice(start, end).join("");
}

/**
 * Validates and normalizes response text (G-BR-005):
 * 1. a string; 2. before trimming, no unpaired surrogate or disallowed control; 3. trim the shared
 * whitespace set; 4. 1–4,000 code points; 5. not only whitespace and format invisibles.
 */
export function validateResponseText(value: unknown): ResponseTextResult {
  if (typeof value !== "string") return { ok: false, reason: "NOT_A_STRING" };
  if (hasUnpairedSurrogate(value) || DISALLOWED_CONTROL.test(value)) {
    return { ok: false, reason: "INVALID_CHARACTERS" };
  }
  const text = trimResponseWhitespace(value);
  const codePoints = Array.from(text);
  if (codePoints.length < 1) return { ok: false, reason: "TOO_SHORT" };
  if (codePoints.length > MAX_RESPONSE_TEXT_CODE_POINTS) return { ok: false, reason: "TOO_LONG" };
  if (codePoints.every((codePoint) => BLANK.has(codePoint))) {
    return { ok: false, reason: "NO_VISIBLE_CONTENT" };
  }
  return { ok: true, text };
}

/** Safe, user-facing messages. They never echo the submitted text. */
export const RESPONSE_TEXT_MESSAGES: Record<ResponseTextFailure, string> = {
  NOT_A_STRING: "Enter the response as text.",
  INVALID_CHARACTERS: "The response contains characters that can't be saved.",
  TOO_SHORT: "Enter a response.",
  TOO_LONG: `Keep the response to at most ${MAX_RESPONSE_TEXT_CODE_POINTS.toLocaleString("en-US")} characters.`,
  NO_VISIBLE_CONTENT: "Enter a response with visible text.",
};
