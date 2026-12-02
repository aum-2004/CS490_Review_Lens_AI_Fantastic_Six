/**
 * S3-G-003: the opaque list cursor from the Feature G contract ("Cursor format and validation").
 *
 * A cursor is unpadded base64url of the canonical UTF-8 JSON
 * `{"v":1,"targetId":"<uuid>","createdAt":"<database timestamp>","id":"<uuid>"}`.
 * `createdAt` is the exact timestamp text the database returned for the last emitted row, never
 * re-formatted through `Date`, so microseconds survive. Any defect, including a different target,
 * makes `decodeResponseCursor` return null; the route answers 400 INVALID_CURSOR without saying why.
 */

export const MAX_CURSOR_LENGTH = 512;

const CURSOR_ALPHABET = /^[A-Za-z0-9_-]+$/;
/** Canonical lowercase 8-4-4-4-12 form. Database UUIDs are already returned this way. */
export const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UTC_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(?:Z|\+00:00)$/;

export type ResponseKey = { createdAt: string; id: string };
export type ResponseCursor = ResponseKey & { targetId: string };

function daysInMonth(year: number, month: number) {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/**
 * A sortable key for a real UTC timestamp in the contract's form (no leap second, at most six
 * fraction digits, `Z` or `+00:00`), or null. Fractions are padded to microseconds, so `.5` and
 * `.500000` compare equal, as they do in PostgreSQL.
 */
export function utcTimestampKey(value: string): string | null {
  const match = UTC_TIMESTAMP.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, fraction = ""] = match;
  const y = Number(year);
  const m = Number(month);
  if (
    y < 1 ||
    m < 1 ||
    m > 12 ||
    Number(day) < 1 ||
    Number(day) > daysInMonth(y, m) ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59
  ) {
    return null;
  }
  return `${year}${month}${day}${hour}${minute}${second}${fraction.padEnd(6, "0")}`;
}

/** Orders rows by (createdAt, id) exactly as PostgreSQL orders timestamptz and uuid. */
export function compareResponseKeys(left: ResponseKey, right: ResponseKey) {
  const leftTime = utcTimestampKey(left.createdAt);
  const rightTime = utcTimestampKey(right.createdAt);
  if (leftTime === null || rightTime === null) throw new Error("Invalid response timestamp.");
  if (leftTime !== rightTime) return leftTime < rightTime ? -1 : 1;
  // Lowercase hex UUIDs sort as text exactly as PostgreSQL sorts uuid (byte order).
  return left.id === right.id ? 0 : left.id < right.id ? -1 : 1;
}

function canonicalJson(cursor: ResponseCursor) {
  // Fixed property order; JSON.stringify adds no whitespace.
  return JSON.stringify({
    v: 1,
    targetId: cursor.targetId,
    createdAt: cursor.createdAt,
    id: cursor.id,
  });
}

export function encodeResponseCursor(cursor: ResponseCursor) {
  return Buffer.from(canonicalJson(cursor), "utf8").toString("base64url");
}

/** The cursor for `targetId`, or null for any malformed, noncanonical or foreign value. */
export function decodeResponseCursor(value: string, targetId: string): ResponseCursor | null {
  if (value.length < 1 || value.length > MAX_CURSOR_LENGTH || !CURSOR_ALPHABET.test(value)) {
    return null;
  }
  let parsed: unknown;
  try {
    const json = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(value, "base64url"));
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (
    Object.keys(record).join(",") !== "v,targetId,createdAt,id" ||
    record.v !== 1 ||
    typeof record.targetId !== "string" ||
    !CANONICAL_UUID.test(record.targetId) ||
    typeof record.createdAt !== "string" ||
    utcTimestampKey(record.createdAt) === null ||
    typeof record.id !== "string" ||
    !CANONICAL_UUID.test(record.id)
  ) {
    return null;
  }
  const cursor = { targetId: record.targetId, createdAt: record.createdAt, id: record.id };
  // Re-encoding rejects whitespace, reordered or duplicate keys, `1.0`, escapes and lenient base64.
  if (encodeResponseCursor(cursor) !== value || cursor.targetId !== targetId) return null;
  return cursor;
}
