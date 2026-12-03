/** @jest-environment node */
import {
  RESPONSE_WHITESPACE,
  trimResponseWhitespace,
  validateResponseText,
  type ResponseTextFailure,
} from "@/services/review-responses/response-text";

// The shared vectors are the rows of `text_vectors` in tests/db/review-responses-persistence.test.sql
// (S3-G-001), in the same order, so the server and the database are checked against one list.
// Database constraint names map to this validator's reasons: allowed_characters → INVALID_CHARACTERS,
// length → TOO_SHORT / TOO_LONG, visible → NO_VISIBLE_CONTENT.
const accepted: [label: string, input: string, stored: string][] = [
  ["plain text", "Thanks for visiting!", "Thanks for visiting!"],
  ["one code point (lower bound)", "x", "x"],
  ["spaces trimmed", "  Thanks!  ", "Thanks!"],
  ["TAB, LF and CR trimmed at the edges", "\n\t\rThanks!\r\n", "Thanks!"],
  [
    "internal CRLF, LF and blank line kept",
    "Line one\r\nLine two\n\nLine three",
    "Line one\r\nLine two\n\nLine three",
  ],
  ["internal lone CR kept", "One\rTwo", "One\rTwo"],
  ["internal TAB kept", "Item\tPrice", "Item\tPrice"],
  ["internal whitespace not collapsed", "a  b   c", "a  b   c"],
  ["Unicode whitespace trimmed", "         　Hi　 ", "Hi"],
  ["BOM trimmed at the edges", "﻿Thanks﻿", "Thanks"],
  ["internal no-break space kept", "a b", "a b"],
  ["internal U+200B kept", "a​b", "a​b"],
  ["internal U+200C kept", "a‌b", "a‌b"],
  ["internal U+200D kept", "a‍b", "a‍b"],
  ["internal U+2060 kept", "a⁠b", "a⁠b"],
  ["internal U+FEFF kept", "a﻿b", "a﻿b"],
  ["leading U+200B kept (not whitespace)", "​Hi", "​Hi"],
  ["trailing U+2060 kept (not whitespace)", "Hi⁠", "Hi⁠"],
  ["decomposed text not NFC-normalized", "Café", "Café"],
  ["precomposed text kept", "Café", "Café"],
  ["Devanagari with combining marks", "नमस्ते", "नमस्ते"],
  ["Arabic (right-to-left) with a mark", "شكراً", "شكراً"],
  [
    "emoji ZWJ sequence and VS16",
    "Family \u{1F468}‍\u{1F469}‍\u{1F467} ❤️",
    "Family \u{1F468}‍\u{1F469}‍\u{1F467} ❤️",
  ],
  ["bidi override kept (not a listed control)", "Thanks‮again", "Thanks‮again"],
  ["soft hyphen kept", "Soft­hyphen", "Soft­hyphen"],
  ["tag character kept", "Flag\u{E0067}", "Flag\u{E0067}"],
  ["CGJ alone is content (not in the set)", "͏", "͏"],
  ["4,000 code points", "a".repeat(4000), "a".repeat(4000)],
  ["4,000 code points after trimming", " " + "a".repeat(4000) + "\n", "a".repeat(4000)],
  ["4,000 emoji (astral) code points", "\u{1F600}".repeat(4000), "\u{1F600}".repeat(4000)],
  ["4,000 code points with invisibles", "a​".repeat(2000), "a​".repeat(2000)],
];

const rejected: [label: string, input: unknown, reason: ResponseTextFailure][] = [
  ["U+0001", "a\u0001b", "INVALID_CHARACTERS"],
  ["U+0008", "a\u0008b", "INVALID_CHARACTERS"],
  ["VT U+000B inside", "a\u000Bb", "INVALID_CHARACTERS"],
  ["FF U+000C inside", "a\u000Cb", "INVALID_CHARACTERS"],
  ["VT leading (not trimmed away)", "\u000BHi", "INVALID_CHARACTERS"],
  ["FF trailing (not trimmed away)", "Hi\u000C", "INVALID_CHARACTERS"],
  ["U+000E", "a\u000Eb", "INVALID_CHARACTERS"],
  ["U+001F", "a\u001Fb", "INVALID_CHARACTERS"],
  ["DEL U+007F", "a\u007Fb", "INVALID_CHARACTERS"],
  ["U+0080", "a\u0080b", "INVALID_CHARACTERS"],
  ["NEL U+0085", "a\u0085b", "INVALID_CHARACTERS"],
  ["U+009F", "a\u009Fb", "INVALID_CHARACTERS"],
  ["control in otherwise blank input", " \u0001 ", "INVALID_CHARACTERS"],
  ["control in over-long input", "a".repeat(4001) + "\u0001", "INVALID_CHARACTERS"],
  ["empty", "", "TOO_SHORT"],
  ["spaces only", "   ", "TOO_SHORT"],
  ["TAB, LF and CR only", "\t\n\r ", "TOO_SHORT"],
  ["Unicode whitespace and BOM only", "  　﻿", "TOO_SHORT"],
  ["4,001 code points", "a".repeat(4001), "TOO_LONG"],
  ["4,001 code points after trimming", " " + "a".repeat(4001) + " ", "TOO_LONG"],
  ["4,001 emoji (astral) code points", "\u{1F600}".repeat(4001), "TOO_LONG"],
  ["U+200B only", "​", "NO_VISIBLE_CONTENT"],
  ["U+200C only", "‌", "NO_VISIBLE_CONTENT"],
  ["U+200D only", "‍", "NO_VISIBLE_CONTENT"],
  ["U+2060 only", "⁠", "NO_VISIBLE_CONTENT"],
  ["invisibles mixed with whitespace", " ​\t‌ ‍⁠ ", "NO_VISIBLE_CONTENT"],
  ["internal BOM between invisibles", "​﻿​", "NO_VISIBLE_CONTENT"],
  // Server only: PostgreSQL text cannot hold these, so the API must reject them first.
  ["null (not a string)", null, "NOT_A_STRING"],
  ["a number", 42, "NOT_A_STRING"],
  ["NUL", "a\u0000b", "INVALID_CHARACTERS"],
  ["NUL at the edge, not trimmed", "\u0000Hi", "INVALID_CHARACTERS"],
  ["unpaired high surrogate", "a\uD800b", "INVALID_CHARACTERS"],
  ["unpaired low surrogate", "a\uDC00b", "INVALID_CHARACTERS"],
  ["high surrogate at the end", "Hi\uD83D", "INVALID_CHARACTERS"],
  ["reversed surrogate pair", "\uDE00\uD83D", "INVALID_CHARACTERS"],
];

describe("S3-G-003 response text (G-BR-005)", () => {
  it.each(accepted)("accepts %s", (_label, input, stored) => {
    expect(validateResponseText(input)).toEqual({ ok: true, text: stored });
  });

  it.each(rejected)("rejects %s", (_label, input, reason) => {
    expect(validateResponseText(input)).toEqual({ ok: false, reason });
  });

  it("matches the shared vector counts of the database test", () => {
    // 31 accepted and 27 rejected rows in S3-G-001's text_vectors, plus 8 server-only rejections.
    expect(accepted).toHaveLength(31);
    expect(rejected).toHaveLength(27 + 8);
  });

  it("uses exactly the contract's whitespace set, which String.prototype.trim also uses", () => {
    const contract = [
      ...Array.from({ length: 5 }, (_, i) => 0x09 + i),
      0x20,
      0xa0,
      0x1680,
      ...Array.from({ length: 11 }, (_, i) => 0x2000 + i),
      0x2028,
      0x2029,
      0x202f,
      0x205f,
      0x3000,
      0xfeff,
    ];
    expect(RESPONSE_WHITESPACE.map((c) => c.codePointAt(0))).toEqual(contract);

    // Every code point, on both sides, is removed by both or by neither.
    const mismatches: number[] = [];
    for (let codePoint = 0; codePoint <= 0x10ffff; codePoint += 1) {
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue;
      const value = String.fromCodePoint(codePoint);
      const wrapped = `${value}x${value}`;
      const removed = trimResponseWhitespace(wrapped) === "x";
      if (removed !== (wrapped.trim() === "x") || removed !== contract.includes(codePoint)) {
        mismatches.push(codePoint);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("counts code points, not UTF-16 units", () => {
    // 2,000 emoji are 4,000 UTF-16 units but 2,000 code points.
    expect(validateResponseText("\u{1F600}".repeat(2000))).toMatchObject({ ok: true });
    expect(validateResponseText("\u{1F600}".repeat(4000) + "a")).toEqual({
      ok: false,
      reason: "TOO_LONG",
    });
  });
});
