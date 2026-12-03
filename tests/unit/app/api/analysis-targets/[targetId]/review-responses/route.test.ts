/** @jest-environment node */
// S3-G-003: the review-response lifecycle API. The real auth guard, ownership check, validators,
// cursor and store run; only the session lookup and the Supabase client (an in-memory fake with
// S3-G-001's observable rules) are replaced.
import { NextRequest } from "next/server";

import * as listRoute from "@/app/api/analysis-targets/[targetId]/review-responses/route";
import * as itemRoute from "@/app/api/analysis-targets/[targetId]/review-responses/[responseId]/route";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthenticatedUser } from "@/services/auth/auth-service";
import {
  decodeResponseCursor,
  encodeResponseCursor,
} from "@/services/review-responses/response-cursor";
import {
  listReviewResponsePage,
  MAX_RESPONSE_PAGE_BYTES,
} from "@/services/review-responses/review-response-store";
import type { ReviewResponse } from "@/types/review-response";
import {
  createFakeResponseDatabase,
  pgTimestamp,
  type FakeOptions,
} from "./fake-response-database";

jest.mock("@/services/auth/auth-service", () => ({ getAuthenticatedUser: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock("next/server", () => ({
  ...jest.requireActual("next/server"),
  connection: jest.fn().mockResolvedValue(undefined),
}));

const USER_A = { id: "11111111-1111-4111-8111-111111111111", email: "a@example.com" };
const USER_B = { id: "22222222-2222-4222-8222-222222222222", email: "b@example.com" };
const TARGET_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TARGET_A2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const TARGET_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MISSING_TARGET = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const REVIEW_A = "0a000000-0000-4000-8000-000000000001";
const REVIEW_A_FREE = "0a000000-0000-4000-8000-000000000002";
const REVIEW_A2 = "0a000000-0000-4000-8000-0000000000a2";
const REVIEW_B = "0b000000-0000-4000-8000-000000000001";
const RESPONSE_A = "0e000000-0000-4000-8000-0000000000a1";
const RESPONSE_A2 = "0e000000-0000-4000-8000-0000000000a2";
const RESPONSE_B = "0e000000-0000-4000-8000-0000000000b1";
const SECRET_TEXT = "Private reply text 7f3c";

const mockedUser = getAuthenticatedUser as jest.MockedFunction<typeof getAuthenticatedUser>;
const mockedClient = createSupabaseServerClient as jest.MockedFunction<
  typeof createSupabaseServerClient
>;

type Row = Record<string, unknown>;
let currentUser: typeof USER_A | null = USER_A;
let db: ReturnType<typeof createFakeResponseDatabase>;
let errorLog: jest.SpyInstance;

const responseRow = (
  id: string,
  targetId: string,
  reviewId: string,
  createdAt: string,
  extra: Row = {},
): Row => ({
  id,
  analysis_target_id: targetId,
  review_id: reviewId,
  response_text: `Response ${id.slice(-4)}`,
  status: "draft",
  created_at: createdAt,
  updated_at: createdAt,
  ...extra,
});

function useDatabase(responses: Row[] = [], options: FakeOptions = {}, extraReviews: Row[] = []) {
  db = createFakeResponseDatabase(
    () => currentUser?.id ?? null,
    {
      targets: [
        {
          id: TARGET_A,
          owner_id: USER_A.id,
          name: "A",
          platform: "google_maps",
          source_url: "https://www.google.com/maps/place/A",
          google_place_id: null,
          created_at: "2026-11-01T00:00:00Z",
        },
        {
          id: TARGET_A2,
          owner_id: USER_A.id,
          name: "A2",
          platform: "google_maps",
          source_url: "https://www.google.com/maps/place/A2",
          google_place_id: null,
          created_at: "2026-11-01T00:00:00Z",
        },
        {
          id: TARGET_B,
          owner_id: USER_B.id,
          name: "B",
          platform: "google_maps",
          source_url: "https://www.google.com/maps/place/B",
          google_place_id: null,
          created_at: "2026-11-01T00:00:00Z",
        },
      ],
      reviews: [
        { id: REVIEW_A, analysis_target_id: TARGET_A, review_text: "Great coffee" },
        { id: REVIEW_A_FREE, analysis_target_id: TARGET_A, review_text: "Slow service" },
        { id: REVIEW_A2, analysis_target_id: TARGET_A2, review_text: "Other analysis" },
        { id: REVIEW_B, analysis_target_id: TARGET_B, review_text: "B's private review" },
        ...extraReviews,
      ],
      responses,
    },
    options,
  );
  mockedClient.mockResolvedValue(db.client as never);
}

const seeded = () => [
  responseRow(RESPONSE_A, TARGET_A, REVIEW_A, pgTimestamp(1), {
    response_text: SECRET_TEXT,
    status: "ready_to_post",
  }),
  responseRow(RESPONSE_A2, TARGET_A2, REVIEW_A2, pgTimestamp(2)),
  responseRow(RESPONSE_B, TARGET_B, REVIEW_B, pgTimestamp(3)),
];

beforeEach(() => {
  currentUser = USER_A;
  mockedUser.mockReset();
  mockedUser.mockImplementation(async () => currentUser);
  mockedClient.mockReset();
  useDatabase(seeded());
  errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  // Logs carry only the operation and a category, never text, ids or SQL.
  for (const call of errorLog.mock.calls) {
    const logged = JSON.stringify(call);
    expect(logged).not.toContain(SECRET_TEXT);
    expect(logged).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(logged).not.toContain("violates");
  }
  errorLog.mockRestore();
});

const base = (targetId: string) =>
  `http://localhost/api/analysis-targets/${targetId}/review-responses`;
const listCtx = (targetId: string) => ({ params: Promise.resolve({ targetId }) }) as never;
const itemCtx = (targetId: string, responseId: string) =>
  ({ params: Promise.resolve({ targetId, responseId }) }) as never;

function list(targetId: string, cursor?: string | string[]) {
  const url = new URL(base(targetId));
  for (const value of [cursor ?? []].flat()) url.searchParams.append("cursor", value);
  return listRoute.GET(new NextRequest(url), listCtx(targetId));
}

function jsonRequest(
  url: string,
  method: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return new NextRequest(url, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body),
  } as never);
}

const create = (targetId: string, body: unknown, headers?: Record<string, string>) =>
  listRoute.POST(jsonRequest(base(targetId), "POST", body, headers), listCtx(targetId));
const patch = (
  targetId: string,
  responseId: string,
  body: unknown,
  headers?: Record<string, string>,
) =>
  itemRoute.PATCH(
    jsonRequest(`${base(targetId)}/${responseId}`, "PATCH", body, headers),
    itemCtx(targetId, responseId),
  );
const remove = (targetId: string, responseId: string, headers: Record<string, string> = {}) =>
  itemRoute.DELETE(
    new NextRequest(`${base(targetId)}/${responseId}`, { method: "DELETE", headers }),
    itemCtx(targetId, responseId),
  );

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const body = await response.json();
  expect(body).toMatchObject({ success: false, error: { code } });
  const text = JSON.stringify(body);
  expect(text).not.toContain(SECRET_TEXT);
  expect(text).not.toMatch(/violates|duplicate key|PGRST|23505|42501/);
  return body;
}

const childCalls = () => db.calls.filter((call) => call.table !== "analysis_targets");
const responseFromRow = (row: Row): ReviewResponse => ({
  id: row.id as string,
  analysisTargetId: row.analysis_target_id as string,
  reviewId: row.review_id as string,
  responseText: row.response_text as string,
  status: row.status as ReviewResponse["status"],
  createdAt: row.created_at as string,
  updatedAt: row.updated_at as string,
});

/** Many responses on TARGET_A, with runs of equal timestamps, inserted in shuffled order. */
function manyResponses(count: number, tieRun = 7) {
  const rows: Row[] = [];
  for (let index = 0; index < count; index += 1) {
    const reviewId = `0d000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
    // Ids are not in creation order, so ties must be broken by id, not by insertion.
    const id = `0f${((index * 7919) % 0xffffff).toString(16).padStart(6, "0")}-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
    rows.push(
      responseRow(id, TARGET_A, reviewId, pgTimestamp(Math.floor(index / tieRun) * 250_001)),
    );
  }
  const reviews = rows.map((row) => ({ id: row.review_id, analysis_target_id: TARGET_A }));
  // Deterministic shuffle so storage order differs from key order.
  const shuffled = rows
    .map((row, i) => ({ row, k: (i * 104729) % rows.length }))
    .sort((a, b) => a.k - b.k)
    .map(({ row }) => row);
  return {
    rows: shuffled,
    reviews,
    sorted: [...rows].sort((a, b) =>
      a.created_at === b.created_at ? (String(a.id) < String(b.id) ? -1 : 1) : 0,
    ),
  };
}

async function listAll(targetId: string) {
  const pages: { responses: ReviewResponse[]; nextCursor: string | null; bytes: number }[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 200; guard += 1) {
    const response = await list(targetId, cursor);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const text = await response.text();
    const body = JSON.parse(text);
    expect(Object.keys(body.data)).toEqual(["targetId", "responses", "nextCursor"]);
    expect(body.data.targetId).toBe(targetId);
    pages.push({ ...body.data, bytes: Buffer.byteLength(text, "utf8") });
    if (body.data.nextCursor === null) return pages;
    cursor = body.data.nextCursor;
  }
  throw new Error("The list did not end.");
}

describe("GET review responses", () => {
  it("requires a session before any database work", async () => {
    currentUser = null;
    const response = await list(TARGET_A);
    expect(response.status).toBe(401);
    expect(db.calls).toHaveLength(0);
  });

  it.each([
    ["another user's", TARGET_B],
    ["a missing", MISSING_TARGET],
    ["a malformed", "not-a-uuid"],
  ])(
    "returns the same 404 for %s analysis, before reading responses or the cursor",
    async (_l, target) => {
      const response = await list(target, "%%%not-a-cursor");
      await expectError(response, 404, "TARGET_NOT_FOUND");
      expect(childCalls()).toHaveLength(0);
    },
  );

  it("returns an empty list with a null cursor", async () => {
    useDatabase([]);
    const response = await list(TARGET_A);
    expect(await response.json()).toEqual({
      success: true,
      data: { targetId: TARGET_A, responses: [], nextCursor: null },
    });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("lists only the analysis's own responses, with the database's exact values", async () => {
    const response = await list(TARGET_A);
    const body = await response.json();
    expect(body.data.responses).toEqual([
      {
        id: RESPONSE_A,
        analysisTargetId: TARGET_A,
        reviewId: REVIEW_A,
        responseText: SECRET_TEXT,
        status: "ready_to_post",
        createdAt: pgTimestamp(1),
        updatedAt: pgTimestamp(1),
      },
    ]);
    expect(body.data.nextCursor).toBeNull();
    // Every response query is scoped to the target by a structured filter.
    for (const call of childCalls()) {
      expect(call.filters[0]).toEqual({ column: "analysis_target_id", op: "eq", value: TARGET_A });
    }
  });

  it("pages through more than 1,000 responses with tied timestamps, checking the session and ownership on every page", async () => {
    const { rows, reviews, sorted } = manyResponses(1_234);
    useDatabase(rows, {}, reviews);
    const pages = await listAll(TARGET_A);

    expect(pages).toHaveLength(13);
    expect(pages.slice(0, -1).every((page) => page.responses.length === 100)).toBe(true);
    expect(pages.at(-1)!.responses).toHaveLength(34);
    expect(pages.flatMap((page) => page.responses)).toEqual(sorted.map(responseFromRow));
    // nextCursor names the last emitted row, for this target only.
    for (const page of pages.slice(0, -1)) {
      const last = page.responses.at(-1)!;
      expect(decodeResponseCursor(page.nextCursor!, TARGET_A)).toEqual({
        targetId: TARGET_A,
        createdAt: last.createdAt,
        id: last.id,
      });
    }
    expect(mockedUser).toHaveBeenCalledTimes(13);
    expect(db.calls.filter((call) => call.table === "analysis_targets")).toHaveLength(13);
    // No offsets: only the keyset filters, and never more than 101 rows asked for.
    for (const call of childCalls()) {
      expect(call.limit).toBeLessThanOrEqual(101);
      expect(call.filters.slice(1).every((f) => ["created_at", "id"].includes(f.column))).toBe(
        true,
      );
    }
  });

  it.each([1, 3, 7, 50])(
    "does not skip or drop rows when the database returns at most %i rows per query",
    async (maxRows) => {
      const { rows, reviews, sorted } = manyResponses(1_050, 9);
      useDatabase(rows, { maxRows }, reviews);
      const pages = await listAll(TARGET_A);
      expect(pages.flatMap((page) => page.responses)).toEqual(sorted.map(responseFromRow));
      expect(pages.slice(0, -1).every((page) => page.responses.length === 100)).toBe(true);
    },
  );

  it("keeps every later row when an earlier row is deleted between pages", async () => {
    const { rows, reviews, sorted } = manyResponses(250);
    useDatabase(rows, {}, reviews);
    const first = await (await list(TARGET_A)).json();
    // Delete a row that was already emitted and one that sits exactly at the cursor.
    db.tables.review_responses = db.tables.review_responses.filter(
      (row) => row.id !== sorted[10].id && row.id !== sorted[99].id,
    );
    const second = await (await list(TARGET_A, first.data.nextCursor)).json();
    const third = await (await list(TARGET_A, second.data.nextCursor)).json();
    expect(third.data.nextCursor).toBeNull();
    expect([...second.data.responses, ...third.data.responses]).toEqual(
      sorted.slice(100).map(responseFromRow),
    );
  });

  it.each([
    ["empty", ""],
    ["not base64url", "%%%"],
    ["over 512 characters", "A".repeat(513)],
    [
      "padded",
      `${encodeResponseCursor({ targetId: TARGET_A, createdAt: pgTimestamp(1), id: RESPONSE_A })}=`,
    ],
    [
      "for another analysis of the same owner",
      encodeResponseCursor({ targetId: TARGET_A2, createdAt: pgTimestamp(1), id: RESPONSE_A }),
    ],
    [
      "for another user's analysis",
      encodeResponseCursor({ targetId: TARGET_B, createdAt: pgTimestamp(1), id: RESPONSE_A }),
    ],
    [
      "with a local time offset",
      Buffer.from(
        `{"v":1,"targetId":"${TARGET_A}","createdAt":"2026-12-02T05:00:00-05:00","id":"${RESPONSE_A}"}`,
      ).toString("base64url"),
    ],
  ])("rejects a cursor that is %s without describing it", async (_label, cursor) => {
    const body = await expectError(await list(TARGET_A, cursor), 400, "INVALID_CURSOR");
    expect(JSON.stringify(body)).not.toMatch(/createdAt|targetId|2026|aaaa/);
    expect(childCalls()).toHaveLength(0);
  });

  it("rejects a repeated cursor parameter", async () => {
    const cursor = encodeResponseCursor({
      targetId: TARGET_A,
      createdAt: pgTimestamp(1),
      id: RESPONSE_A,
    });
    await expectError(await list(TARGET_A, [cursor, cursor]), 400, "INVALID_CURSOR");
  });

  it("does not let user B use user A's cursor on either analysis", async () => {
    const cursor = encodeResponseCursor({
      targetId: TARGET_A,
      createdAt: pgTimestamp(1),
      id: RESPONSE_A,
    });
    currentUser = USER_B;
    await expectError(await list(TARGET_A, cursor), 404, "TARGET_NOT_FOUND");
    await expectError(await list(TARGET_B, cursor), 400, "INVALID_CURSOR");
  });

  it("fails the whole page when a later query fails, returning no partial rows", async () => {
    const { rows, reviews } = manyResponses(300);
    useDatabase(
      rows,
      {
        maxRows: 40,
        failWhen: (call, index) =>
          call.table === "review_responses" && index > 3
            ? { code: "XX000", message: "boom violates" }
            : null,
      },
      reviews,
    );
    const body = await expectError(await list(TARGET_A), 500, "REVIEW_RESPONSES_FAILED");
    expect(body.error).not.toHaveProperty("data");
    expect(errorLog).toHaveBeenCalledWith(expect.any(String), {
      operation: "list-review-responses",
      category: "REVIEW_RESPONSES_UNAVAILABLE",
    });
  });

  it.each([
    ["another analysis's row", { analysis_target_id: TARGET_A2 }],
    ["an unknown status", { status: "posted" }],
    ["a timestamp in another zone", { created_at: "2026-12-02T05:00:00-05:00" }],
    ["unstored text", { response_text: "  padded  " }],
  ])("fails safely when the database returns %s", async (_label, change) => {
    useDatabase([responseRow(RESPONSE_A, TARGET_A, REVIEW_A, pgTimestamp(1), change)]);
    // The fake applies RLS by the row's target, so read the bad row through a spoofed filter result.
    if ("analysis_target_id" in change) {
      db.tables.review_responses[0].analysis_target_id = TARGET_A;
      const original = db.client.from;
      db.client.from = ((table: string) => {
        const builder = original(table);
        const then = builder.then.bind(builder);
        builder.then = ((resolve: (value: unknown) => unknown, reject: never) =>
          then(
            (result: { data: Row[] | null; error: unknown }) =>
              resolve({
                ...result,
                data: result.data?.map((row) => ({ ...row, ...change })) ?? null,
              }),
            reject,
          )) as never;
        return builder;
      }) as never;
    }
    await expectError(await list(TARGET_A), 500, "REVIEW_RESPONSES_FAILED");
  });

  it("fails safely when the database returns rows out of order", async () => {
    useDatabase([
      responseRow(RESPONSE_A, TARGET_A, REVIEW_A, pgTimestamp(5)),
      responseRow(RESPONSE_A2, TARGET_A, REVIEW_A_FREE, pgTimestamp(1)),
    ]);
    const original = db.client.from;
    db.client.from = ((table: string) => {
      const builder = original(table);
      builder.order = (() => builder) as never; // Ignore ordering: storage order comes back.
      return builder;
    }) as never;
    await expectError(await list(TARGET_A), 500, "REVIEW_RESPONSES_FAILED");
  });

  it("measures the real serialized page: 100 maximum-length Unicode and escaped responses fit in 2 MiB", async () => {
    // Every code point is 4 UTF-8 bytes or a 2-byte JSON escape: the heaviest text the rules allow.
    const heavy = '\u{1F600}"\\\u{10FFFF}'.repeat(1000);
    expect(Array.from(heavy)).toHaveLength(4000);
    const rows = Array.from({ length: 101 }, (_, i) =>
      responseRow(
        `0f000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        TARGET_A,
        `0d000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        pgTimestamp(i * 999_999 + 1),
        { response_text: heavy },
      ),
    );
    useDatabase(
      rows,
      {},
      rows.map((row) => ({ id: row.review_id, analysis_target_id: TARGET_A })),
    );
    const pages = await listAll(TARGET_A);
    expect(pages.map((page) => page.responses.length)).toEqual([100, 1]);
    expect(pages[0].bytes).toBeLessThanOrEqual(MAX_RESPONSE_PAGE_BYTES);
    expect(pages[0].bytes).toBeGreaterThan(1_200_000);
    expect(pages[0].responses[99].responseText).toBe(heavy);
  });
});

describe("list page byte limit", () => {
  const rows = Array.from({ length: 30 }, (_, i) =>
    responseRow(
      `0f000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      TARGET_A,
      `0d000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      pgTimestamp(i + 1),
      { response_text: `é"${"x".repeat(i * 10)}` },
    ),
  );

  it("emits fewer rows to stay within the byte limit, and continues from the last emitted row", async () => {
    useDatabase(
      rows,
      {},
      rows.map((row) => ({ id: row.review_id, analysis_target_id: TARGET_A })),
    );
    const emitted: ReviewResponse[] = [];
    let cursor = null;
    for (let guard = 0; guard < 30; guard += 1) {
      const page = await listReviewResponsePage(db.client as never, TARGET_A, cursor, {
        maxPageBytes: 3_000,
      });
      const bytes = Buffer.byteLength(JSON.stringify({ success: true, data: page }), "utf8");
      expect(bytes).toBeLessThanOrEqual(3_000);
      expect(page.responses.length).toBeGreaterThan(0);
      emitted.push(...page.responses);
      if (!page.nextCursor) break;
      cursor = decodeResponseCursor(page.nextCursor, TARGET_A);
      expect(cursor).toMatchObject({ id: page.responses.at(-1)!.id });
    }
    expect(emitted).toEqual(rows.map(responseFromRow));
  });

  it("uses the full byte budget: one byte less would drop a row", async () => {
    useDatabase(
      rows.slice(0, 5),
      {},
      rows.slice(0, 5).map((row) => ({ id: row.review_id, analysis_target_id: TARGET_A })),
    );
    const all = await listReviewResponsePage(db.client as never, TARGET_A, null);
    const exact = Buffer.byteLength(JSON.stringify({ success: true, data: all }), "utf8");
    expect(
      (await listReviewResponsePage(db.client as never, TARGET_A, null, { maxPageBytes: exact }))
        .responses,
    ).toHaveLength(5);
    const smaller = await listReviewResponsePage(db.client as never, TARGET_A, null, {
      maxPageBytes: exact - 1,
    });
    expect(smaller.responses).toHaveLength(4);
    expect(smaller.nextCursor).not.toBeNull();
  });

  it("fails rather than return an empty page that cannot advance", async () => {
    useDatabase(
      rows.slice(0, 2),
      {},
      rows.slice(0, 2).map((row) => ({ id: row.review_id, analysis_target_id: TARGET_A })),
    );
    await expect(
      listReviewResponsePage(db.client as never, TARGET_A, null, { maxPageBytes: 200 }),
    ).rejects.toMatchObject({ code: "REVIEW_RESPONSES_UNAVAILABLE" });
  });
});

describe("POST review responses", () => {
  it("creates a draft with normalized text for a review of the analysis", async () => {
    const response = await create(TARGET_A, {
      reviewId: REVIEW_A_FREE,
      responseText: "  Thank you!\n",
    });
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(body).toEqual({
      success: true,
      data: { targetId: TARGET_A, response: responseFromRow(db.tables.review_responses.at(-1)!) },
    });
    expect(body.data.response).toMatchObject({
      reviewId: REVIEW_A_FREE,
      responseText: "Thank you!",
      status: "draft",
    });
    // The review is checked by id and target, reading only its id.
    expect(db.calls.find((call) => call.table === "reviews")).toMatchObject({
      columns: "id",
      filters: [
        { column: "id", op: "eq", value: REVIEW_A_FREE },
        { column: "analysis_target_id", op: "eq", value: TARGET_A },
      ],
    });
  });

  it("accepts a maximum-length response sent with every character escaped", async () => {
    const escaped = `{"reviewId":"${REVIEW_A_FREE}","responseText":"${"\\ud83d\\ude00".repeat(4000)}"}`;
    expect(Buffer.byteLength(escaped)).toBeLessThan(64 * 1024);
    const response = await create(TARGET_A, escaped);
    expect(response.status).toBe(201);
    expect(Array.from((await response.json()).data.response.responseText)).toHaveLength(4000);
  });

  it("requires a session, and rejects cross-site requests before any database work", async () => {
    currentUser = null;
    expect((await create(TARGET_A, { reviewId: REVIEW_A_FREE, responseText: "Hi" })).status).toBe(
      401,
    );
    currentUser = USER_A;
    for (const headers of [
      { "sec-fetch-site": "cross-site" },
      { origin: "https://evil.example" },
    ] as Record<string, string>[]) {
      await expectError(
        await create(TARGET_A, { reviewId: REVIEW_A_FREE, responseText: "Hi" }, headers),
        403,
        "FORBIDDEN",
      );
    }
    expect(db.calls).toHaveLength(0);
  });

  it.each([TARGET_B, MISSING_TARGET, "not-a-uuid"])(
    "returns 404 for target %s without reading the body or reviews",
    async (target) => {
      const request = jsonRequest(base(target), "POST", { reviewId: REVIEW_B, responseText: "Hi" });
      await expectError(await listRoute.POST(request, listCtx(target)), 404, "TARGET_NOT_FOUND");
      expect(request.bodyUsed).toBe(false);
      expect(childCalls()).toHaveLength(0);
    },
  );

  it.each([
    ["another user's review", REVIEW_B],
    ["a review of another analysis of the same owner", REVIEW_A2],
    ["a missing review", "0a000000-0000-4000-8000-00000000ffff"],
    ["a malformed review id", "review-1"],
    ["an uppercase review id", REVIEW_A_FREE.toUpperCase()],
  ])("returns 404 REVIEW_NOT_FOUND for %s and writes nothing", async (_label, reviewId) => {
    const before = db.tables.review_responses.length;
    await expectError(
      await create(TARGET_A, { reviewId, responseText: "Hi" }),
      404,
      "REVIEW_NOT_FOUND",
    );
    expect(db.tables.review_responses).toHaveLength(before);
  });

  it("returns 409 for a second response and never overwrites the first", async () => {
    await expectError(
      await create(TARGET_A, { reviewId: REVIEW_A, responseText: "Replacement" }),
      409,
      "RESPONSE_EXISTS",
    );
    expect(db.tables.review_responses.find((row) => row.id === RESPONSE_A)).toMatchObject({
      response_text: SECRET_TEXT,
      status: "ready_to_post",
    });
    expect(db.calls.filter((call) => call.op === "update")).toHaveLength(0);
  });

  it.each([
    ["the review is deleted after the check", "reviews", "REVIEW_NOT_FOUND", 404],
    ["the analysis is deleted after the check", "analysis_targets", "TARGET_NOT_FOUND", 404],
  ])("maps a race where %s to a safe 404", async (_label, table, code, status) => {
    useDatabase(seeded(), {
      beforeWrite: () => {
        if (table === "reviews")
          db.tables.reviews = db.tables.reviews.filter((r) => r.id !== REVIEW_A_FREE);
        else
          db.tables.analysis_targets = db.tables.analysis_targets.filter((t) => t.id !== TARGET_A);
      },
    });
    await expectError(
      await create(TARGET_A, { reviewId: REVIEW_A_FREE, responseText: "Hi" }),
      status,
      code,
    );
  });

  it("returns a sanitized 500 for any other database failure", async () => {
    useDatabase(seeded(), {
      failWhen: (call) =>
        call.op === "insert" ? { code: "XX000", message: "internal violates secret" } : null,
    });
    await expectError(
      await create(TARGET_A, { reviewId: REVIEW_A_FREE, responseText: SECRET_TEXT }),
      500,
      "REVIEW_RESPONSES_FAILED",
    );
    expect(errorLog).toHaveBeenCalledWith(expect.any(String), {
      operation: "create-review-response",
      category: "REVIEW_RESPONSES_UNAVAILABLE",
    });
  });

  it.each([
    ["a non-JSON content type", "plain text", { "content-type": "text/plain" }],
    ["a form content type", "reviewId=x", { "content-type": "application/x-www-form-urlencoded" }],
    ["malformed JSON", "{", {}],
    ["invalid UTF-8", new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x7d]), {}],
    ["an array", [], {}],
    ["null", null, {}],
    [
      "an unknown key",
      { reviewId: REVIEW_A_FREE, responseText: "Hi", status: "manually_posted" },
      {},
    ],
    [
      "a body-supplied target",
      { reviewId: REVIEW_A_FREE, responseText: "Hi", targetId: TARGET_A },
      {},
    ],
    [
      "a body-supplied owner",
      { reviewId: REVIEW_A_FREE, responseText: "Hi", ownerId: USER_A.id },
      {},
    ],
    ["a missing reviewId", { responseText: "Hi" }, {}],
    ["a numeric reviewId", { reviewId: 1, responseText: "Hi" }, {}],
    ["a non-string response", { reviewId: REVIEW_A_FREE, responseText: ["Hi"] }, {}],
  ])("rejects %s with 400 INVALID_REQUEST", async (_label, body, headers) => {
    await expectError(
      await create(TARGET_A, body, headers as Record<string, string>),
      400,
      "INVALID_REQUEST",
    );
    expect(
      db.calls.filter((call) => call.table === "reviews" || call.op === "insert"),
    ).toHaveLength(0);
  });

  it("rejects a body over 64 KiB while streaming, even without Content-Length", async () => {
    const big = JSON.stringify({ reviewId: REVIEW_A_FREE, responseText: "a".repeat(64 * 1024) });
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(big));
        controller.close();
      },
    });
    const request = new NextRequest(base(TARGET_A), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: stream,
      duplex: "half",
    } as never);
    expect(request.headers.get("content-length")).toBeNull();
    await expectError(await listRoute.POST(request, listCtx(TARGET_A)), 400, "INVALID_REQUEST");
    // A declared oversize is rejected without reading.
    await expectError(
      await create(TARGET_A, "{}", { "content-length": String(64 * 1024 + 1) }),
      400,
      "INVALID_REQUEST",
    );
  });

  it.each([
    ["blank text", "   \n\t"],
    ["invisible-only text", "​⁠"],
    ["a disallowed control", "Thanks\u000B"],
    ["NUL", "a\u0000b"],
    ["an unpaired surrogate", "a\uD800b"],
    ["4,001 code points", "\u{1F600}".repeat(4001)],
  ])(
    "rejects %s with 400 INVALID_RESPONSE_TEXT before the database",
    async (_label, responseText) => {
      const body = await expectError(
        await create(TARGET_A, { reviewId: REVIEW_A_FREE, responseText }),
        400,
        "INVALID_RESPONSE_TEXT",
      );
      expect(body.error.fieldErrors).toEqual({ responseText: expect.any(String) });
      expect(db.calls.filter((call) => call.op === "insert")).toHaveLength(0);
    },
  );

  it("sends an escaped lone surrogate as JSON and still rejects it", async () => {
    await expectError(
      await create(TARGET_A, `{"reviewId":"${REVIEW_A_FREE}","responseText":"a\\udc00"}`),
      400,
      "INVALID_RESPONSE_TEXT",
    );
  });
});

describe("PATCH review responses", () => {
  it("changes the status only, keeping text and returning the stored row", async () => {
    const response = await patch(TARGET_A, RESPONSE_A, { status: "manually_posted" });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(body.data).toEqual({
      targetId: TARGET_A,
      response: responseFromRow(db.tables.review_responses[0]),
    });
    expect(body.data.response).toMatchObject({
      status: "manually_posted",
      responseText: SECRET_TEXT,
    });
    const update = db.calls.find((call) => call.op === "update")!;
    expect(update.filters).toEqual([
      { column: "id", op: "eq", value: RESPONSE_A },
      { column: "analysis_target_id", op: "eq", value: TARGET_A },
    ]);
  });

  it("returns the database's draft status after a text change, and keeps the status for the same text", async () => {
    const changed = await (await patch(TARGET_A, RESPONSE_A, { responseText: "New reply" })).json();
    expect(changed.data.response).toMatchObject({ responseText: "New reply", status: "draft" });
    await patch(TARGET_A, RESPONSE_A, { status: "ready_to_post" });
    const same = await (
      await patch(TARGET_A, RESPONSE_A, { responseText: "  New reply  " })
    ).json();
    expect(same.data.response).toMatchObject({
      responseText: "New reply",
      status: "ready_to_post",
    });
  });

  it.each([
    ["both fields", { responseText: "Hi", status: "draft" }, "INVALID_REQUEST"],
    ["no field", {}, "INVALID_REQUEST"],
    ["an unknown key", { note: "x" }, "INVALID_REQUEST"],
    ["an identity change", { reviewId: REVIEW_A_FREE }, "INVALID_REQUEST"],
    ["a numeric status", { status: 1 }, "INVALID_REQUEST"],
    ["a null text", { responseText: null }, "INVALID_REQUEST"],
    ["the derived none status", { status: "none" }, "INVALID_RESPONSE_STATUS"],
    ["a posted status", { status: "posted" }, "INVALID_RESPONSE_STATUS"],
    ["blank text", { responseText: " 　 " }, "INVALID_RESPONSE_TEXT"],
  ])("rejects %s with 400 and changes nothing", async (_label, body, code) => {
    await expectError(await patch(TARGET_A, RESPONSE_A, body), 400, code);
    expect(db.calls.filter((call) => call.op === "update")).toHaveLength(0);
    expect(db.tables.review_responses[0]).toMatchObject({
      response_text: SECRET_TEXT,
      status: "ready_to_post",
    });
  });

  it.each([
    ["another user's response", RESPONSE_B],
    ["a response of another analysis of the same owner", RESPONSE_A2],
    ["a missing response", "0e000000-0000-4000-8000-00000000ffff"],
  ])("returns 404 RESPONSE_NOT_FOUND for %s", async (_label, responseId) => {
    await expectError(
      await patch(TARGET_A, responseId, { status: "draft" }),
      404,
      "RESPONSE_NOT_FOUND",
    );
    expect(db.tables.review_responses.map((row) => row.status)).toEqual([
      "ready_to_post",
      "draft",
      "draft",
    ]);
  });

  it("returns 404 for a malformed response id before reading the body", async () => {
    const request = jsonRequest(`${base(TARGET_A)}/nope`, "PATCH", { status: "draft" });
    await expectError(
      await itemRoute.PATCH(request, itemCtx(TARGET_A, "nope")),
      404,
      "RESPONSE_NOT_FOUND",
    );
    expect(request.bodyUsed).toBe(false);
    expect(childCalls()).toHaveLength(0);
  });

  it("checks the session, origin and ownership before the response", async () => {
    currentUser = null;
    expect((await patch(TARGET_A, RESPONSE_A, { status: "draft" })).status).toBe(401);
    currentUser = USER_A;
    await expectError(
      await patch(TARGET_A, RESPONSE_A, { status: "draft" }, { "sec-fetch-site": "cross-site" }),
      403,
      "FORBIDDEN",
    );
    expect(db.calls).toHaveLength(0);
    currentUser = USER_B;
    await expectError(
      await patch(TARGET_A, RESPONSE_A, { status: "draft" }),
      404,
      "TARGET_NOT_FOUND",
    );
    expect(childCalls()).toHaveLength(0);
  });

  it("maps a database text or status rejection to 400 and other failures to 500", async () => {
    useDatabase(seeded(), {
      failWhen: (call) =>
        call.op === "update" ? { code: "23514", message: "REVIEW_RESPONSE_TEXT_INVALID" } : null,
    });
    await expectError(
      await patch(TARGET_A, RESPONSE_A, { responseText: "Hi" }),
      400,
      "INVALID_RESPONSE_TEXT",
    );
    useDatabase(seeded(), {
      failWhen: (call) =>
        call.op === "update" ? { code: "23514", message: "REVIEW_RESPONSE_STATUS_INVALID" } : null,
    });
    await expectError(
      await patch(TARGET_A, RESPONSE_A, { status: "draft" }),
      400,
      "INVALID_RESPONSE_STATUS",
    );
    useDatabase(seeded(), {
      failWhen: (call) =>
        call.op === "update" ? { code: "57014", message: "canceling statement" } : null,
    });
    await expectError(
      await patch(TARGET_A, RESPONSE_A, { status: "draft" }),
      500,
      "REVIEW_RESPONSES_FAILED",
    );
  });

  it("returns 404 when the response is deleted before the update", async () => {
    useDatabase(seeded(), {
      beforeWrite: () => (db.tables.review_responses = db.tables.review_responses.slice(1)),
    });
    await expectError(
      await patch(TARGET_A, RESPONSE_A, { status: "draft" }),
      404,
      "RESPONSE_NOT_FOUND",
    );
  });
});

describe("DELETE review responses", () => {
  it("deletes the response, keeps the review, and returns the deleted id", async () => {
    const response = await remove(TARGET_A, RESPONSE_A);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      success: true,
      data: { targetId: TARGET_A, responseId: RESPONSE_A },
    });
    expect(db.tables.review_responses.map((row) => row.id)).toEqual([RESPONSE_A2, RESPONSE_B]);
    expect(db.tables.reviews.some((row) => row.id === REVIEW_A)).toBe(true);
    // A second delete affects zero rows, which is not success.
    await expectError(await remove(TARGET_A, RESPONSE_A), 404, "RESPONSE_NOT_FOUND");
  });

  it.each([
    ["another user's response", RESPONSE_B],
    ["a response of another analysis of the same owner", RESPONSE_A2],
    ["a malformed id", "0E000000-0000-4000-8000-0000000000A2"],
  ])("returns 404 for %s and deletes nothing", async (_label, responseId) => {
    await expectError(await remove(TARGET_A, responseId), 404, "RESPONSE_NOT_FOUND");
    expect(db.tables.review_responses).toHaveLength(3);
  });

  it("rejects a cross-site DELETE and needs the owner", async () => {
    await expectError(
      await remove(TARGET_A, RESPONSE_A, { "sec-fetch-site": "cross-site" }),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await remove(TARGET_A, RESPONSE_A, { origin: "https://evil.example", host: "localhost" }),
      403,
      "FORBIDDEN",
    );
    currentUser = USER_B;
    await expectError(await remove(TARGET_A, RESPONSE_A), 404, "TARGET_NOT_FOUND");
    currentUser = null;
    expect((await remove(TARGET_A, RESPONSE_A)).status).toBe(401);
    expect(db.tables.review_responses).toHaveLength(3);
  });

  it("returns a sanitized 500 when the delete fails", async () => {
    useDatabase(seeded(), {
      failWhen: (call) => (call.op === "delete" ? { code: "XX000", message: "violates" } : null),
    });
    await expectError(await remove(TARGET_A, RESPONSE_A), 500, "REVIEW_RESPONSES_FAILED");
  });
});
