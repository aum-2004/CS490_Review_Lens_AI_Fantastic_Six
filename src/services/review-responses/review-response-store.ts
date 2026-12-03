import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ResponseStatus, ReviewResponse, ReviewResponseList } from "@/types/review-response";
import {
  CANONICAL_UUID,
  compareResponseKeys,
  encodeResponseCursor,
  type ResponseKey,
  utcTimestampKey,
} from "./response-cursor";
import { validateResponseText } from "./response-text";

/**
 * S3-G-003: reads and writes `public.review_responses` (S3-G-001) for one owned analysis.
 *
 * `client` must be the cookie-scoped session client, never a service-role client, so RLS checks
 * ownership again on every statement. The caller has already proven, with getOwnedTargetOrThrow,
 * that `targetId` belongs to the session user, and passes the database's own spelling of the id.
 * Every query is filtered by that target and, for a single response, by its id too.
 */

export const RESPONSE_PAGE_SIZE = 100;
/** The complete serialized `{success,data}` envelope of one list page, in UTF-8 bytes. */
export const MAX_RESPONSE_PAGE_BYTES = 2 * 1024 * 1024;

const TABLE = "review_responses";
const COLUMNS = "id, analysis_target_id, review_id, response_text, status, created_at, updated_at";
const STATUSES: readonly ResponseStatus[] = ["draft", "ready_to_post", "manually_posted"];

export type ReviewResponseStoreErrorCode =
  | "TARGET_NOT_FOUND"
  | "REVIEW_NOT_FOUND"
  | "RESPONSE_NOT_FOUND"
  | "RESPONSE_EXISTS"
  | "INVALID_RESPONSE_TEXT"
  | "INVALID_RESPONSE_STATUS"
  | "REVIEW_RESPONSES_UNAVAILABLE";

/** Carries only a category. The message the route shows is chosen by the route. */
export class ReviewResponseStoreError extends Error {
  constructor(readonly code: ReviewResponseStoreErrorCode) {
    super(code);
    this.name = "ReviewResponseStoreError";
  }
}

const unavailable = () => new ReviewResponseStoreError("REVIEW_RESPONSES_UNAVAILABLE");

type DatabaseError = { code?: unknown; message?: unknown } | null;

/** Maps a failed insert or update to a safe category. Nothing from the error is returned. */
function writeError(error: NonNullable<DatabaseError>) {
  switch (error.code) {
    case "23505": // review_responses_one_per_review_key: never upsert (G-BR-004).
      return new ReviewResponseStoreError("RESPONSE_EXISTS");
    case "23503": // The review (or its analysis) was deleted after the check.
      return new ReviewResponseStoreError("REVIEW_NOT_FOUND");
    case "42501": // RLS: the analysis is no longer owned by the session user.
      return new ReviewResponseStoreError("TARGET_NOT_FOUND");
    case "23502":
    case "23514":
      // The trigger and CHECK constraints name the field in the message (S3-G-001).
      return new ReviewResponseStoreError(
        typeof error.message === "string" && error.message.toLowerCase().includes("status")
          ? "INVALID_RESPONSE_STATUS"
          : "INVALID_RESPONSE_TEXT",
      );
    default:
      return unavailable();
  }
}

/** Text exactly as the database stores it: valid and already normalized. */
function isStoredText(text: string) {
  const result = validateResponseText(text);
  return result.ok && result.text === text;
}

/**
 * The row as the shared ReviewResponse, or null if it breaks the contract (wrong target, unknown
 * status, unstored text, or a timestamp that could not round-trip through a cursor).
 */
function toReviewResponse(row: unknown, targetId: string): ReviewResponse | null {
  if (typeof row !== "object" || row === null) return null;
  const value = row as Record<string, unknown>;
  if (
    typeof value.id !== "string" ||
    !CANONICAL_UUID.test(value.id) ||
    value.analysis_target_id !== targetId ||
    typeof value.review_id !== "string" ||
    !CANONICAL_UUID.test(value.review_id) ||
    typeof value.response_text !== "string" ||
    !isStoredText(value.response_text) ||
    !STATUSES.includes(value.status as ResponseStatus) ||
    typeof value.created_at !== "string" ||
    utcTimestampKey(value.created_at) === null ||
    typeof value.updated_at !== "string" ||
    utcTimestampKey(value.updated_at) === null
  ) {
    return null;
  }
  // Key order is the wire order. Timestamps are the database's exact text (no Date round trip).
  return {
    id: value.id,
    analysisTargetId: targetId,
    reviewId: value.review_id,
    responseText: value.response_text,
    status: value.status as ResponseStatus,
    createdAt: value.created_at,
    updatedAt: value.updated_at,
  };
}

function toReviewResponses(data: unknown, targetId: string, limit: number) {
  if (!Array.isArray(data) || data.length > limit) throw unavailable();
  return data.map((row) => {
    const response = toReviewResponse(row, targetId);
    if (!response) throw unavailable();
    return response;
  });
}

type ListOptions = { pageSize?: number; maxPageBytes?: number };

/**
 * One page of the analysis's responses in ascending (createdAt, id) order, after `cursor` when one
 * is given (G-BR-015: no total cap, no offsets).
 *
 * Rows come from two structured, target-scoped keyset queries: the same timestamp with a greater
 * id, then a greater timestamp. The database may return fewer rows than asked for, so a short
 * result never ends a branch: each branch continues from its own last row until a query returns
 * nothing or 101 rows are gathered (100 to emit plus one that proves another page exists). The page
 * is then cut down, if needed, so the whole envelope fits in 2 MiB, and `nextCursor` names the last
 * emitted row. Any failure rejects the whole page; nothing partial is returned.
 */
export async function listReviewResponsePage(
  client: SupabaseClient,
  targetId: string,
  cursor: ResponseKey | null,
  { pageSize = RESPONSE_PAGE_SIZE, maxPageBytes = MAX_RESPONSE_PAGE_BYTES }: ListOptions = {},
): Promise<ReviewResponseList> {
  const wanted = pageSize + 1;
  const gathered: ReviewResponse[] = [];
  let last: ResponseKey | null = cursor;

  const scoped = () => client.from(TABLE).select(COLUMNS).eq("analysis_target_id", targetId);

  /** Appends a batch, which must continue the strict ascending order after `after`. */
  const take = async (
    query: PromiseLike<{ data: unknown; error: DatabaseError }>,
    limit: number,
    belongs: (row: ReviewResponse) => boolean,
  ) => {
    const { data, error } = await query;
    if (error) throw unavailable();
    const batch = toReviewResponses(data, targetId, limit);
    for (const row of batch) {
      const previous = gathered.at(-1) ?? last;
      if (!belongs(row) || (previous && compareResponseKeys(previous, row) >= 0)) {
        throw unavailable(); // Out of order or outside the branch: never guess.
      }
      gathered.push(row);
    }
    return batch;
  };

  let exhausted = false;
  if (!last) {
    const limit = wanted;
    const batch = await take(
      scoped()
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(limit),
      limit,
      () => true,
    );
    if (batch.length === 0) exhausted = true;
    else last = batch.at(-1)!;
  }

  while (!exhausted && gathered.length < wanted) {
    const position: ResponseKey = last!;
    const positionTime = utcTimestampKey(position.createdAt);

    // Branch 1: the same timestamp, greater id. Continues from its own last id until empty.
    let equalFrom = position.id;
    while (gathered.length < wanted) {
      const limit = wanted - gathered.length;
      const batch = await take(
        scoped()
          .eq("created_at", position.createdAt)
          .gt("id", equalFrom)
          .order("id", { ascending: true })
          .limit(limit),
        limit,
        (row) => utcTimestampKey(row.createdAt) === positionTime,
      );
      if (batch.length === 0) break;
      equalFrom = batch.at(-1)!.id;
    }
    if (gathered.length >= wanted) break;

    // Branch 2: a greater timestamp. A non-empty result moves the position to its last row, and the
    // loop continues from there with both query shapes. Only an empty result ends the list.
    const limit = wanted - gathered.length;
    const batch = await take(
      scoped()
        .gt("created_at", position.createdAt)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(limit),
      limit,
      (row) => utcTimestampKey(row.createdAt)! > positionTime!,
    );
    if (batch.length === 0) exhausted = true;
    else last = batch.at(-1)!;
  }

  return fitPage(targetId, gathered, pageSize, maxPageBytes);
}

const byteLength = (value: string) => Buffer.byteLength(value, "utf8");

/**
 * Emits as many gathered rows as fit both the row limit and the byte limit of the complete
 * `{"success":true,"data":{...}}` serialization. Any gathered row not emitted proves another page.
 */
function fitPage(
  targetId: string,
  gathered: ReviewResponse[],
  pageSize: number,
  maxPageBytes: number,
): ReviewResponseList {
  const envelope = (page: ReviewResponseList) => JSON.stringify({ success: true, data: page });
  const page = (count: number): ReviewResponseList => {
    const responses = gathered.slice(0, count);
    const lastEmitted = responses.at(-1);
    return {
      targetId,
      responses,
      nextCursor:
        count < gathered.length && lastEmitted
          ? encodeResponseCursor({
              targetId,
              createdAt: lastEmitted.createdAt,
              id: lastEmitted.id,
            })
          : null,
    };
  };

  // Size arithmetic avoids serializing up to 100 candidate pages: an envelope is the empty envelope
  // plus each row's JSON, the commas between rows, and the cursor in place of `null`.
  const empty = byteLength(envelope(page(0)));
  const rowBytes = gathered.map((row) => byteLength(JSON.stringify(row)));
  let count = Math.min(pageSize, gathered.length);
  const sizeOf = (n: number) => {
    const cursor = page(n).nextCursor;
    const rows = rowBytes.slice(0, n).reduce((sum, bytes) => sum + bytes, 0);
    return (
      empty + rows + Math.max(n - 1, 0) + (cursor ? byteLength(JSON.stringify(cursor)) - 4 : 0)
    );
  };
  while (count > 0 && sizeOf(count) > maxPageBytes) count -= 1;

  const result = page(count);
  // The final serialization is measured too. A page with rows left over must advance, so an empty
  // page that still has rows (one row cannot fit) fails instead of looping the client.
  if (byteLength(envelope(result)) > maxPageBytes || (count === 0 && gathered.length > 0)) {
    throw unavailable();
  }
  return result;
}

/**
 * Creates a draft response (G-BR-006) for a review of this analysis. The review is looked up by id
 * and target, selecting only its id, so another analysis's review is never read. A duplicate is
 * RESPONSE_EXISTS; the existing response is not changed.
 */
export async function createReviewResponse(
  client: SupabaseClient,
  targetId: string,
  reviewId: string,
  responseText: string,
): Promise<ReviewResponse> {
  if (!CANONICAL_UUID.test(reviewId)) throw new ReviewResponseStoreError("REVIEW_NOT_FOUND");
  const review = await client
    .from("reviews")
    .select("id")
    .eq("id", reviewId)
    .eq("analysis_target_id", targetId)
    .maybeSingle();
  if (review.error) throw unavailable();
  if (!review.data) throw new ReviewResponseStoreError("REVIEW_NOT_FOUND");

  const { data, error } = await client
    .from(TABLE)
    .insert({ analysis_target_id: targetId, review_id: reviewId, response_text: responseText })
    .select(COLUMNS)
    .single();
  if (error) throw writeError(error);
  const created = toReviewResponse(data, targetId);
  if (!created || created.reviewId !== reviewId || created.status !== "draft") throw unavailable();
  return created;
}

/**
 * Changes exactly the text or the status of one response of this analysis and returns the stored
 * row. The database resets the status to draft when the normalized text changes (S3-G-001).
 */
export async function updateReviewResponse(
  client: SupabaseClient,
  targetId: string,
  responseId: string,
  change: { responseText: string } | { status: ResponseStatus },
): Promise<ReviewResponse> {
  if (!CANONICAL_UUID.test(responseId)) throw new ReviewResponseStoreError("RESPONSE_NOT_FOUND");
  const { data, error } = await client
    .from(TABLE)
    .update(
      "responseText" in change ? { response_text: change.responseText } : { status: change.status },
    )
    .eq("id", responseId)
    .eq("analysis_target_id", targetId)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw writeError(error);
  if (!data) throw new ReviewResponseStoreError("RESPONSE_NOT_FOUND");
  const updated = toReviewResponse(data, targetId);
  if (!updated || updated.id !== responseId) throw unavailable();
  return updated;
}

/** Deletes one response of this analysis; the review stays (G-BR-010). Zero rows is a 404. */
export async function deleteReviewResponse(
  client: SupabaseClient,
  targetId: string,
  responseId: string,
): Promise<void> {
  if (!CANONICAL_UUID.test(responseId)) throw new ReviewResponseStoreError("RESPONSE_NOT_FOUND");
  const { data, error } = await client
    .from(TABLE)
    .delete()
    .eq("id", responseId)
    .eq("analysis_target_id", targetId)
    .select("id")
    .maybeSingle();
  if (error) throw unavailable();
  if (!data) throw new ReviewResponseStoreError("RESPONSE_NOT_FOUND");
  if ((data as { id?: unknown }).id !== responseId) throw unavailable();
}
