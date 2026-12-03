/** @jest-environment node */
import {
  compareResponseKeys,
  decodeResponseCursor,
  encodeResponseCursor,
  utcTimestampKey,
} from "@/services/review-responses/response-cursor";

const TARGET = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_TARGET = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ID = "0f000000-0000-4000-8000-000000000001";
const CREATED = "2026-12-02T10:11:12.123456+00:00";

const base64url = (text: string) => Buffer.from(text, "utf8").toString("base64url");
const json = (createdAt = CREATED, id = ID, targetId = TARGET) =>
  `{"v":1,"targetId":"${targetId}","createdAt":"${createdAt}","id":"${id}"}`;

describe("S3-G-003 list cursor", () => {
  it("is unpadded base64url of the canonical JSON and decodes back exactly", () => {
    const cursor = encodeResponseCursor({ targetId: TARGET, createdAt: CREATED, id: ID });
    expect(cursor).toBe(base64url(json()));
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeResponseCursor(cursor, TARGET)).toEqual({
      targetId: TARGET,
      createdAt: CREATED,
      id: ID,
    });
  });

  it("keeps the database timestamp text, including every fraction digit", () => {
    for (const createdAt of [
      "2026-12-02T10:11:12+00:00",
      "2026-12-02T10:11:12.1+00:00",
      "2026-12-02T10:11:12.000001Z",
      "2024-02-29T23:59:59.999999+00:00",
    ]) {
      const cursor = encodeResponseCursor({ targetId: TARGET, createdAt, id: ID });
      expect(decodeResponseCursor(cursor, TARGET)?.createdAt).toBe(createdAt);
    }
  });

  it.each([
    ["empty", ""],
    ["too long", "A".repeat(513)],
    ["padding", `${base64url(json())}=`],
    ["standard base64 alphabet", Buffer.from(json() + "??>").toString("base64")],
    ["whitespace", ` ${base64url(json())}`],
    ["not JSON", base64url("cursor")],
    ["invalid UTF-8", Buffer.from([0x7b, 0xff, 0x7d]).toString("base64url")],
    ["null", base64url("null")],
    ["array", base64url(`[${json()}]`)],
    ["version 2", base64url(json().replace('"v":1', '"v":2'))],
    ["version as 1.0", base64url(json().replace('"v":1', '"v":1.0'))],
    ["version as a string", base64url(json().replace('"v":1', '"v":"1"'))],
    ["extra whitespace", base64url(json().replace(",", ", "))],
    [
      "reordered keys",
      base64url(`{"targetId":"${TARGET}","v":1,"createdAt":"${CREATED}","id":"${ID}"}`),
    ],
    ["duplicate key", base64url(json().replace("}", `,"id":"${ID}"}`))],
    ["missing key", base64url(`{"v":1,"targetId":"${TARGET}","createdAt":"${CREATED}"}`)],
    ["extra key", base64url(json().replace("}", ',"ownerId":"x"}'))],
    ["escaped character", base64url(json().replace('"v"', '"\\u0076"'))],
    ["uppercase uuid", base64url(json(CREATED, ID.toUpperCase()))],
    ["braced uuid", base64url(json(CREATED, `{${ID}}`))],
    ["foreign target", base64url(json(CREATED, ID, OTHER_TARGET))],
    ["local offset", base64url(json("2026-12-02T10:11:12-05:00"))],
    ["no zone", base64url(json("2026-12-02T10:11:12"))],
    ["seven fraction digits", base64url(json("2026-12-02T10:11:12.1234567+00:00"))],
    ["space separator", base64url(json("2026-12-02 10:11:12+00:00"))],
    ["February 30", base64url(json("2026-02-30T00:00:00Z"))],
    ["February 29 outside a leap year", base64url(json("2026-02-29T00:00:00Z"))],
    ["leap second", base64url(json("2026-12-31T23:59:60Z"))],
    ["hour 24", base64url(json("2026-12-02T24:00:00Z"))],
    ["month 13", base64url(json("2026-13-02T10:11:12Z"))],
  ])("rejects %s", (_label, value) => {
    expect(decodeResponseCursor(value, TARGET)).toBeNull();
  });

  it("rejects a valid cursor for a different requested target", () => {
    const cursor = encodeResponseCursor({ targetId: TARGET, createdAt: CREATED, id: ID });
    expect(decodeResponseCursor(cursor, OTHER_TARGET)).toBeNull();
  });

  it("orders keys by exact time, then id, without losing microseconds", () => {
    const at = (createdAt: string, id = ID) => ({ createdAt, id });
    expect(compareResponseKeys(at("2026-12-02T10:11:12.000001Z"), at("2026-12-02T10:11:12Z"))).toBe(
      1,
    );
    expect(
      compareResponseKeys(at("2026-12-02T10:11:12.5Z"), at("2026-12-02T10:11:12.500000+00:00")),
    ).toBe(0);
    expect(
      compareResponseKeys(
        at(CREATED, "00000000-0000-4000-8000-000000000002"),
        at(CREATED, "00000000-0000-4000-8000-00000000000a"),
      ),
    ).toBe(-1);
    expect(
      compareResponseKeys(
        at("2026-12-02T10:11:13Z"),
        at("2026-12-02T10:11:12.999999Z", "f".repeat(8) + ID.slice(8)),
      ),
    ).toBe(1);
    expect(utcTimestampKey("2000-02-29T00:00:00Z")).not.toBeNull();
    expect(utcTimestampKey("1900-02-29T00:00:00Z")).toBeNull();
    expect(() => compareResponseKeys(at("bad"), at(CREATED))).toThrow();
  });
});
