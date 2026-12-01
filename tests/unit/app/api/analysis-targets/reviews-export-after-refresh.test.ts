/** @jest-environment node */
// S3-010 x S3-017: the CSV export after a successful refresh is the promoted current dataset, with
// each retained, updated, and new review exactly once. The real export route, auth guard, ownership
// check, review service, supabase-review-store (a real supabase-js client over a local HTTP
// fixture), and CSV builder run. Only the session lookup and the database are replaced.
//
// The fixture rows are tests/fixtures/export-after-refresh.json. tests/db/export-after-refresh.test.sql
// runs the same batches through the real refresh RPCs and merge and proves the stored dataset, read
// with this store's query, is exactly `exportAfter`. This test proves the export turns that dataset
// into the CSV unchanged, read fresh at request time.
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";

import * as reviewsExportRoute from "@/app/api/analysis-targets/[targetId]/reviews/export/route";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthenticatedUser } from "@/services/auth/auth-service";

import scenario from "../../../../fixtures/export-after-refresh.json";

jest.mock("@/services/auth/auth-service", () => ({ getAuthenticatedUser: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock("next/server", () => ({
  ...jest.requireActual("next/server"),
  connection: jest.fn().mockResolvedValue(undefined),
}));

const USER_A = { id: "11111111-1111-4111-8111-111111111111", email: "a@example.com" };
const USER_B = { id: "22222222-2222-4222-8222-222222222222", email: "b@example.com" };
const TARGET_A1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01";
const TARGET_A2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02";
const TARGET_B1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01";
const HEADER = [
  "Rating",
  "Review Text",
  "Review Date",
  "Reviewer Name",
  "Source Review ID",
  "Review URL",
];

/** One exported review, in the fixture's CSV-column terms. */
type ExportRow = {
  rating: number;
  text: string;
  reviewDate: string | null;
  reviewerName: string | null;
  sourceReviewId: string | null;
  reviewUrl: string | null;
};
type Row = {
  id: string;
  analysis_target_id: string;
  review_text: string;
  rating: number;
  source_review_id: string | null;
  reviewer_name: string | null;
  review_date: string | null;
  review_url: string | null;
  source_metadata: Record<string, unknown> | null;
  created_at: string;
};

/** The stable identity S3-011 matches on: the source id, else reviewer + time. */
const identityOf = (row: Pick<ExportRow, "sourceReviewId" | "reviewerName" | "reviewDate">) =>
  row.sourceReviewId ?? `${row.reviewerName}|${row.reviewDate}`;
const recordOf = (row: ExportRow) => [
  String(row.rating),
  row.text,
  row.reviewDate ?? "",
  row.reviewerName ?? "",
  row.sourceReviewId ?? "",
  row.reviewUrl ?? "",
];

function storedRow(row: ExportRow, targetId: string, id: string, createdAt: string): Row {
  return {
    id,
    analysis_target_id: targetId,
    review_text: row.text,
    rating: row.rating,
    source_review_id: row.sourceReviewId,
    reviewer_name: row.reviewerName,
    review_date: row.reviewDate,
    review_url: row.reviewUrl,
    source_metadata: null,
    created_at: createdAt,
  };
}

/** The reviews and targets tables behind a real supabase-js client. */
function database() {
  const targets = [
    { id: TARGET_A1, owner_id: USER_A.id, name: "Export A1" },
    { id: TARGET_A2, owner_id: USER_A.id, name: "Export A2" },
    { id: TARGET_B1, owner_id: USER_B.id, name: "Export B1" },
  ].map((target) => ({
    ...target,
    platform: "google_maps",
    source_url: "https://www.google.com/maps/place/Export",
    google_place_id: null,
    created_at: "2026-11-01T00:00:00+00:00",
  }));
  // First collection on A1; the same source ids on another target and another account.
  const reviews: Row[] = [
    ...scenario.exportBefore.map((row, index) =>
      storedRow(
        row,
        TARGET_A1,
        `a1000000-0000-4000-8000-00000000000${index + 1}`,
        "2026-11-20T12:00:00+00:00",
      ),
    ),
    ...scenario.exportBefore.map((row, index) =>
      storedRow(
        { ...row, text: `A2 copy of ${row.text}` },
        TARGET_A2,
        `a2000000-0000-4000-8000-00000000000${index + 1}`,
        "2026-11-20T12:00:00+00:00",
      ),
    ),
    ...scenario.exportBefore.map((row, index) =>
      storedRow(
        { ...row, text: `B1 copy of ${row.text}` },
        TARGET_B1,
        `b1000000-0000-4000-8000-00000000000${index + 1}`,
        "2026-11-20T12:00:00+00:00",
      ),
    ),
  ];
  const reviewReads: URL[] = [];

  const client = createClient("http://supabase.fixture", "dummy-publishable-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        const isReview = url.pathname.endsWith("/reviews");
        let selected: Record<string, unknown>[] = isReview ? [...reviews] : [...targets];
        for (const [key, value] of url.searchParams)
          if (value.startsWith("eq."))
            selected = selected.filter((row) => String(row[key]) === value.slice(3));
        if (isReview) {
          reviewReads.push(url);
          // The store's contract: (created_at, id) order, then offset/limit pages.
          expect(url.searchParams.get("order")).toBe("created_at.asc,id.asc");
          selected.sort(
            (a, b) =>
              String(a.created_at).localeCompare(String(b.created_at)) ||
              String(a.id).localeCompare(String(b.id)),
          );
          const offset = Number(url.searchParams.get("offset") ?? 0);
          selected = selected.slice(offset, offset + Number(url.searchParams.get("limit")));
        }
        const fields = url.searchParams.get("select")!.split(",");
        return new Response(
          JSON.stringify(
            selected.map((row) => Object.fromEntries(fields.map((field) => [field, row[field]]))),
          ),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    },
  });
  jest.mocked(createSupabaseServerClient).mockResolvedValue(client);

  return {
    reviews,
    reviewReads,
    a1Rows: () => reviews.filter((row) => row.analysis_target_id === TARGET_A1),
    /**
     * Commits a successful refresh of A1 to `exportAfter`, as the SQL test proves the real merge
     * does: matched reviews are updated in place (same id and created_at), new ones are added with
     * a later created_at, and nothing is removed.
     */
    promote() {
      scenario.exportAfter.forEach((expected, index) => {
        const stored = reviews.find(
          (row) =>
            row.analysis_target_id === TARGET_A1 &&
            identityOf({
              sourceReviewId: row.source_review_id,
              reviewerName: row.reviewer_name,
              reviewDate: row.review_date,
            }) === identityOf(expected),
        );
        if (stored) {
          const { id, created_at } = stored;
          Object.assign(stored, storedRow(expected, TARGET_A1, id, created_at));
        } else {
          reviews.push(
            storedRow(
              expected,
              TARGET_A1,
              `a1000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`,
              `2026-11-27T09:0${index}:00+00:00`,
            ),
          );
        }
      });
    },
  };
}

const BOM = String.fromCharCode(0xfeff);

/** RFC 4180 parser for the export's format: BOM, every cell quoted, CRLF records. */
function parseCsv(text: string): string[][] {
  expect(text.startsWith(BOM)).toBe(true);
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 1; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      record.push(cell);
      cell = "";
    } else if (char === "\r" && text[index + 1] === "\n") {
      record.push(cell);
      records.push(record);
      record = [];
      cell = "";
      index++;
    } else throw new Error(`Unquoted character in CSV: ${JSON.stringify(char)}`);
  }
  expect({ record, cell, quoted }).toEqual({ record: [], cell: "", quoted: false });
  return records;
}

async function exportCsv(targetId = TARGET_A1) {
  const response = await reviewsExportRoute.GET(
    new NextRequest(`http://localhost/api/analysis-targets/${targetId}/reviews/export`),
    { params: Promise.resolve({ targetId }) } as never,
  );
  // Response.text() would drop the BOM; decode the bytes as the browser saves them.
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { response, text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) };
}

function byIdentity(records: string[][]) {
  const counts = new Map<string, number>();
  const rows = new Map<string, string[]>();
  for (const record of records) {
    const key = identityOf({
      sourceReviewId: record[4] || null,
      reviewerName: record[3] || null,
      reviewDate: record[2] || null,
    });
    counts.set(key, (counts.get(key) ?? 0) + 1);
    rows.set(key, record);
  }
  return { counts, rows };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getAuthenticatedUser).mockResolvedValue(USER_A);
});

it("exports each retained, updated, and new review exactly once after a successful refresh", async () => {
  const db = database();
  const before = await exportCsv();
  expect(before.response.status).toBe(200);
  const [beforeHeader, ...beforeRecords] = parseCsv(before.text);
  expect(beforeHeader).toEqual(HEADER);
  expect(beforeRecords).toEqual(scenario.exportBefore.map(recordOf));

  db.promote();
  const after = await exportCsv();

  expect(after.response.status).toBe(200);
  expect(after.response.headers.get("Cache-Control")).toBe("private, no-store");
  const [header, ...records] = parseCsv(after.text);
  // Header and column order are unchanged.
  expect(header).toEqual(HEADER);

  const { counts, rows } = byIdentity(records);
  const expected = new Map(scenario.exportAfter.map((row) => [identityOf(row), recordOf(row)]));
  // Retained reviews (absent from both refresh batches): exactly once, unchanged.
  for (const key of scenario.retained) {
    expect([key, counts.get(key)]).toEqual([key, 1]);
    expect(rows.get(key)).toEqual(beforeRecords.find((record) => record[4] === key));
  }
  // Updated reviews: exactly once, with the refreshed values, never the replaced ones.
  for (const key of scenario.updated) {
    expect([key, counts.get(key)]).toEqual([key, 1]);
    expect(rows.get(key)).toEqual(expected.get(key));
  }
  for (const stale of scenario.staleValues) {
    expect(records.flat()).not.toContain(stale);
  }
  // New reviews: exactly once, with their values.
  for (const key of scenario.added) {
    expect([key, counts.get(key)]).toEqual([key, 1]);
    expect(rows.get(key)).toEqual(expected.get(key));
  }
  // Nothing else: one record per review of the current dataset, as many as are stored.
  expect(counts.size).toBe(scenario.exportAfter.length);
  expect(records).toHaveLength(db.a1Rows().length);
  expect(records).toHaveLength(scenario.exportAfter.length);

  // The whole file, in the store's (created_at, id) order: kept rows first, new rows after.
  expect(records).toEqual(scenario.exportAfter.map(recordOf));
  // Only the active target: another target and another account with the same ids never appear.
  expect(after.text).not.toMatch(/A2 copy of|B1 copy of/);
  // Each export read the stored rows at request time.
  expect(db.reviewReads.length).toBeGreaterThanOrEqual(4);
  expect(
    db.reviewReads.every((url) => url.searchParams.get("analysis_target_id") === `eq.${TARGET_A1}`),
  ).toBe(true);
});

it("exports the same file after a failed refresh, which stores nothing", async () => {
  const db = database();
  db.promote();
  const first = await exportCsv();
  const reads = db.reviewReads.length;

  // finish_ingestion_attempt refuses reviews on a failed completion: the rows do not change.
  const second = await exportCsv();

  expect(second.response.status).toBe(200);
  expect(second.text).toBe(first.text);
  expect(db.reviewReads.length).toBeGreaterThan(reads);
});

it("never exports the refreshed dataset to another account", async () => {
  const db = database();
  db.promote();
  jest.mocked(getAuthenticatedUser).mockResolvedValue(USER_B);

  const { response } = await exportCsv(TARGET_A1);

  expect(response.status).toBe(404);
  expect(db.reviewReads).toHaveLength(0);
});
