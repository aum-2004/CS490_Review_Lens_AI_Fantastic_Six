/** @jest-environment node */
import { createClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthenticatedUser } from "@/services/auth/auth-service";
import { answerQuestion, type QaModelCaller } from "@/services/qa/answer-question";
import { buildReviewDatasetContext } from "@/services/qa/review-context";
import { QaResponseError } from "@/services/qa/qa-response";
import type { QaModelRequest } from "@/services/qa/system-prompt";

import { claimFrom, claimReply, quoteOf } from "../../../helpers/qa-harness/grounded-reply";

// S3-010: a question asked after a successful refresh is answered from the CURRENT persisted
// dataset. The context is rebuilt from the database on every question (no server memo), a review
// refreshed in place keeps its id with its updated text, new reviews join, and absent ones stay.

jest.mock("server-only", () => ({}));
jest.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock("@/services/auth/auth-service", () => ({ getAuthenticatedUser: jest.fn() }));

const USER = "11111111-1111-4111-8111-111111111111";
const TARGET = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const OTHER_TARGET = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const R1 = "c1000000-0000-4000-8000-000000000001";
const R2 = "c1000000-0000-4000-8000-000000000002";
const R3 = "c1000000-0000-4000-8000-000000000003";

const ORIGINAL = "Flaky croissants and friendly staff every single morning.";
const EDITED = "Edited later: the croissants were stale this whole week.";

type Row = {
  id: string;
  analysis_target_id: string;
  review_text: string;
  rating: number;
  review_date: string | null;
  created_at: string;
};

/** The persisted reviews table behind the real Supabase client (deterministic HTTP fixture). */
function database() {
  const rows: Row[] = [
    {
      id: R1,
      analysis_target_id: TARGET,
      review_text: ORIGINAL,
      rating: 5,
      review_date: "2026-11-01T10:00:00Z",
      created_at: "2026-11-20T12:00:00Z",
    },
    {
      id: R2,
      analysis_target_id: TARGET,
      review_text: "Coffee is strong and the room is quiet for working.",
      rating: 4,
      review_date: null,
      created_at: "2026-11-20T12:00:01Z",
    },
    {
      id: "c1000000-0000-4000-8000-0000000000ff",
      analysis_target_id: OTHER_TARGET,
      review_text: "OTHER_TARGET_PRIVATE_MARKER",
      rating: 1,
      review_date: null,
      created_at: "2026-11-20T12:00:00Z",
    },
  ];
  const reviewReads: URL[] = [];
  const client = createClient("http://supabase.fixture", "dummy-publishable-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        const isReview = url.pathname.endsWith("/reviews");
        if (isReview) reviewReads.push(url);
        let selected: Record<string, unknown>[] = isReview
          ? [...rows].sort((a, b) =>
              a.created_at === b.created_at
                ? a.id.localeCompare(b.id)
                : a.created_at.localeCompare(b.created_at),
            )
          : [
              {
                id: TARGET,
                owner_id: USER,
                name: "Bakery",
                platform: "google_maps",
                source_url: "https://www.google.com/maps/place/Bakery",
                google_place_id: null,
                created_at: "2026-11-01T00:00:00Z",
              },
            ];
        for (const [key, value] of url.searchParams)
          if (value.startsWith("eq."))
            selected = selected.filter((row) => row[key] === value.slice(3));
        const count = selected.length;
        const fields = url.searchParams.get("select")!.split(",");
        selected = selected
          .slice(0, Number(url.searchParams.get("limit") ?? Infinity))
          .map((row) => Object.fromEntries(fields.map((field) => [field, row[field]])));
        return new Response(JSON.stringify(selected), {
          headers: isReview
            ? {
                "Content-Range": selected.length
                  ? `0-${selected.length - 1}/${count}`
                  : `*/${count}`,
              }
            : {},
        });
      },
    },
  });
  jest.mocked(createSupabaseServerClient).mockResolvedValue(client);
  return { rows, reviewReads };
}

/** A fake model that cites one review and quotes `text` from it. */
function modelQuoting(review: { id: string; text: string }) {
  return jest.fn<ReturnType<QaModelCaller>, [QaModelRequest]>(async () => ({
    text: JSON.stringify(
      claimReply.answered([claimFrom("Reviewers comment on croissants.", review)]),
    ),
  }));
}

/** The S3-009/S3-011 merge, as the database applies it on a successful refresh. */
function applySuccessfulRefresh(rows: Row[]) {
  rows[0].review_text = EDITED; // same id and created_at: updated in place
  rows[0].rating = 2;
  rows.push({
    id: R3,
    analysis_target_id: TARGET,
    review_text: "New this refresh: tea served cold twice.",
    rating: 1,
    review_date: null,
    created_at: "2026-11-27T09:01:00Z",
  });
  // R2 was absent from the partial provider response and stays in the dataset.
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getAuthenticatedUser).mockResolvedValue({ id: USER, email: "fixture@example.com" });
});

it("answers a question after a refresh from the updated, accumulated persisted reviews", async () => {
  const db = database();
  const before = modelQuoting({ id: R1, text: ORIGINAL });
  const first = await answerQuestion(TARGET, "How are the croissants?", {
    buildReviewDatasetContext,
    callModel: before,
  });
  expect(first.citedReviewIds).toEqual([R1]);
  expect(first.answer).toContain(quoteOf(ORIGINAL));
  expect(before.mock.calls[0][0].reviewIds).toEqual([R1, R2]);

  applySuccessfulRefresh(db.rows);

  const after = modelQuoting({ id: R1, text: EDITED });
  const second = await answerQuestion(TARGET, "How are the croissants now?", {
    buildReviewDatasetContext,
    callModel: after,
  });
  const sent = after.mock.calls[0][0];
  // The whole current dataset: R1 (same id, current text), R2 (kept), R3 (new), in stored order.
  expect(sent.reviewIds).toEqual([R1, R2, R3]);
  expect(sent.input).toContain(EDITED);
  expect(sent.input).not.toContain(ORIGINAL);
  expect(sent.input).not.toContain("OTHER_TARGET_PRIVATE_MARKER");
  expect(second.citedReviewIds).toEqual([R1]);
  expect(second.answer).toContain(quoteOf(EDITED));
  // Each question re-read the persisted rows; nothing was memoized between them.
  expect(db.reviewReads).toHaveLength(2);
});

it("rejects a quote of the pre-refresh text, so stale evidence can't be cited", async () => {
  const db = database();
  await buildReviewDatasetContext(TARGET);
  applySuccessfulRefresh(db.rows);
  await expect(
    answerQuestion(TARGET, "How are the croissants?", {
      buildReviewDatasetContext,
      callModel: modelQuoting({ id: R1, text: ORIGINAL }),
    }),
  ).rejects.toBeInstanceOf(QaResponseError);
});

it("uses the same dataset after a failed refresh, which persists nothing", async () => {
  database();
  const beforeFailure = await buildReviewDatasetContext(TARGET);
  // A failed completion leaves every row unchanged (finish_ingestion_attempt refuses reviews).
  const afterFailure = await buildReviewDatasetContext(TARGET);
  expect(afterFailure.evidenceJson).toBe(beforeFailure.evidenceJson);
  expect(afterFailure.reviewCount).toBe(2);
});
