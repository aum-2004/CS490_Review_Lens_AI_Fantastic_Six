/** @jest-environment node */
/**
 * S3-012 (S3-BR-016): every way a refresh can fail leaves the last known-good dataset untouched and
 * answers with a fixed, safe response.
 *
 * Real: both route handlers (`POST .../ingestion/reingest` starts a refresh, `POST .../ingestion/refresh`
 * checks it), beginIngestion / reconcileIngestion, the attempt writer and refresh reserver (with
 * their PostgREST error mapping), the Outscraper client, adapter, normalizer, and in-batch collapse.
 * Replaced: the verified session, the ownership read, the provider network (a fake fetch; no live
 * call), and PostgreSQL. FakeDatabase answers the lifecycle RPCs like the SQL does: a completion
 * is one call that either commits everything or rolls back every partial write.
 * tests/db/preserve-known-good-data.test.sql proves the real RPCs behave that way.
 */
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { POST as startRefresh } from "@/app/api/analysis-targets/[targetId]/ingestion/reingest/route";
import { POST as checkRefresh } from "@/app/api/analysis-targets/[targetId]/ingestion/refresh/route";
import { requireApiUser } from "@/services/auth/access-control";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getOwnedTargetOrThrow } from "@/services/analysis-targets/target-ownership";
import {
  createIngestionAttemptWriter,
  getBoundAttempt,
  getLatestAttempt,
  type IngestionAttemptRow,
} from "@/services/ingestion/ingestion-attempt-repository";
import { reingestErrorMessage } from "@/services/ingestion/ingestion-reingest-state";
import { ingestionErrorMessage } from "@/services/ingestion/ingestion-state";

jest.mock("@/services/auth/access-control", () => ({ requireApiUser: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock("@/lib/supabase/ingestion-admin", () => ({
  createIngestionAdminClient: () => {
    throw new Error("tests must never build a service-role client");
  },
}));
jest.mock("@/services/ingestion/ingestion-recovery", () => ({
  ingestionRecoveryConfigured: () => true,
}));
jest.mock("@/services/ingestion/ingestion-runtime", () => ({
  ingestionEnabled: () => true,
  ingestionStorageApproved: () => true,
  ingestionDependencies: () => mockDependencies(),
}));
jest.mock("@/services/ingestion/ingestion-reingest", () => {
  const actual = jest.requireActual("@/services/ingestion/ingestion-reingest");
  return {
    ...actual,
    ingestionReingestDependencies: () => ({
      ...mockDependencies(),
      reserve: actual.createReingestReserver(mockDb.admin),
    }),
  };
});
jest.mock("@/services/analysis-targets/target-ownership", () => ({
  ...jest.requireActual("@/services/analysis-targets/target-ownership"),
  getOwnedTargetOrThrow: jest.fn(),
}));
jest.mock("@/services/ingestion/ingestion-attempt-repository", () => ({
  ...jest.requireActual("@/services/ingestion/ingestion-attempt-repository"),
  getLatestAttempt: jest.fn(),
  getBoundAttempt: jest.fn(),
}));

const OWNER = "11111111-1111-4111-8111-111111111111";
const TARGET = "33333333-3333-4333-8333-333333333333";
const PLACE_ID = "ChIJKnownGoodBakery";
const SOURCE_URL = "https://www.google.com/maps/place/Known+Good+Bakery";
const IDENTITY = { placeId: PLACE_ID, businessName: "Known Good Bakery" };
// Planted in provider bodies, database errors, and the API key: none may reach a response or log.
const SECRET = "SECRET-7f3c";
const API_KEY = `synthetic-outscraper-key-${SECRET}`;

type Attempt = IngestionAttemptRow & {
  attempt_kind: "initial" | "reingest";
  is_save_as_copy: boolean;
};
type StoredReview = {
  id: string;
  analysis_target_id: string;
  review_text: string;
  rating: number;
  source_review_id: string | null;
  reviewer_name: string | null;
  review_date: string | null;
  created_at: number;
  updated_at: number;
  /** Incremented on every write, like a new row version in PostgreSQL. */
  version: number;
};
type RpcResult = {
  data: unknown;
  error: { code: string; message: string; details?: string } | null;
};
type FinishFault = "connection" | { midMergeAtRow: number };

const HOLDS = ["SUBMISSION_UNCERTAIN", "RESULT_WINDOW_EXPIRED"];
const LOOKUP_CODES = ["INGESTION_FAILED", "SOURCE_IDENTITY_UNVERIFIED", "NO_REVIEWS"];
const fail = (code: string, message: string, details?: string): RpcResult => ({
  data: null,
  error: { code, message, details },
});

/** The lifecycle RPCs as finish_ingestion_attempt / reserve_reingestion_attempt implement them. */
class FakeDatabase {
  reviews: StoredReview[] = [];
  attempts: Attempt[] = [];
  /** Consumed by the next finish_ingestion_attempt calls, in order. */
  finishFaults: FinishFault[] = [];
  readonly calls: string[] = [];
  private clock = 0;
  private ids = 0;

  readonly admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      this.calls.push(name);
      return this.rpc(name, args);
    },
  } as unknown as SupabaseClient;

  seedInitialCollection() {
    const attempt = this.insertAttempt("initial");
    Object.assign(attempt, {
      provider_request_id: "initial-job",
      status: "succeeded",
      finished_at: "2026-11-20T12:01:00Z",
      saved_count: 3,
      verified_identity: IDENTITY,
      identity_basis: "expected_place_id",
    });
    this.merge([
      { text: "Warm bread", rating: 5, source_review_id: "k1", reviewer_name: "Ana" },
      { text: "Slow queue", rating: 2, source_review_id: "k2", reviewer_name: null },
      { text: "Lovely staff", rating: 4, source_review_id: null, reviewer_name: "Bo" },
    ]);
  }

  latest() {
    return this.attempts.at(-1) ?? null;
  }

  private insertAttempt(kind: Attempt["attempt_kind"]): Attempt {
    const attempt: Attempt = {
      id: `attempt-${++this.ids}-${SECRET}`,
      analysis_target_id: TARGET,
      owner_id: OWNER,
      source_url: SOURCE_URL,
      submitted_query: PLACE_ID,
      query_kind: "place_id",
      expected_place_id: PLACE_ID,
      provider_request_id: null,
      status: "processing",
      started_at: new Date().toISOString(),
      finished_at: null,
      saved_count: 0,
      skipped_count: 0,
      error_code: null,
      identity_basis: null,
      verified_identity: null,
      attempt_kind: kind,
      is_save_as_copy: false,
    };
    this.attempts.push(attempt);
    return attempt;
  }

  /** Mirrors merge_target_reviews: update by source id (or name + text), else insert. Never deletes. */
  private merge(rows: Record<string, unknown>[], faultAtRow?: number) {
    let saved = 0;
    rows.forEach((row, index) => {
      if (
        index === faultAtRow ||
        typeof row.rating !== "number" ||
        row.rating < 1 ||
        row.rating > 5
      )
        throw new Error("check_violation");
      const stored = this.reviews.find(
        (review) =>
          review.analysis_target_id === TARGET &&
          (row.source_review_id
            ? review.source_review_id === row.source_review_id
            : !review.source_review_id &&
              review.reviewer_name === (row.reviewer_name ?? null) &&
              review.review_text === row.text),
      );
      const fields = {
        review_text: row.text as string,
        rating: row.rating as number,
        source_review_id: (row.source_review_id as string | null) ?? null,
        reviewer_name: (row.reviewer_name as string | null) ?? null,
        review_date: (row.review_date as string | null) ?? null,
      };
      if (!stored) {
        const now = ++this.clock;
        this.reviews.push({
          id: `review-${++this.ids}`,
          analysis_target_id: TARGET,
          ...fields,
          created_at: now,
          updated_at: now,
          version: 1,
        });
        saved++;
        return;
      }
      const merged = {
        ...fields,
        source_review_id: stored.source_review_id ?? fields.source_review_id,
        reviewer_name: fields.reviewer_name ?? stored.reviewer_name,
        review_date: fields.review_date ?? stored.review_date,
      };
      const current = {
        review_text: stored.review_text,
        rating: stored.rating,
        source_review_id: stored.source_review_id,
        reviewer_name: stored.reviewer_name,
        review_date: stored.review_date,
      };
      if (JSON.stringify(merged) !== JSON.stringify(current))
        Object.assign(stored, merged, { updated_at: ++this.clock, version: stored.version + 1 });
    });
    return saved;
  }

  private rpc(name: string, args: Record<string, unknown>): RpcResult {
    const attempt = this.attempts.find(
      (row) => row.id === args.p_attempt_id && row.owner_id === args.p_owner_id,
    );
    switch (name) {
      case "reserve_reingestion_attempt": {
        if (args.p_target_id !== TARGET || args.p_owner_id !== OWNER)
          return fail("P0002", "Target unavailable");
        const active = this.attempts.find(
          (row) => row.status === "processing" || HOLDS.includes(row.error_code ?? ""),
        );
        if (active)
          return fail(
            "P0001",
            active.status === "processing" ? "REINGEST_IN_PROGRESS" : "REINGEST_BLOCKED",
          );
        if (!this.attempts.some((row) => row.status === "succeeded"))
          return fail("P0001", "REINGEST_UNAVAILABLE");
        if (this.attempts.filter((row) => !row.is_save_as_copy).length >= 5)
          return fail("P0001", "INGESTION_START_LIMIT");
        return {
          data: { attempt: { ...this.insertAttempt("reingest") }, created: true },
          error: null,
        };
      }
      case "bind_ingestion_job": {
        if (!attempt) return fail("P0002", "Target unavailable");
        if (attempt.status === "processing" && !attempt.provider_request_id)
          attempt.provider_request_id = args.p_request_id as string;
        return { data: { ...attempt }, error: null };
      }
      case "expire_bound_ingestion_attempt":
        return attempt
          ? { data: { ...attempt }, error: null }
          : fail("P0002", "Target unavailable");
      case "expire_unbound_ingestion_attempt": {
        if (!attempt) return fail("P0002", "Target unavailable");
        if (
          attempt.status === "processing" &&
          !attempt.provider_request_id &&
          Date.parse(attempt.started_at) < Date.now() - 60_000
        )
          Object.assign(attempt, {
            status: "failed",
            error_code: "SUBMISSION_UNCERTAIN",
            finished_at: new Date().toISOString(),
          });
        return { data: { ...attempt }, error: null };
      }
      case "finish_ingestion_attempt":
        return this.finish(attempt, args);
    }
    return fail("42883", `function ${name} does not exist`);
  }

  private finish(attempt: Attempt | undefined, args: Record<string, unknown>): RpcResult {
    if (!attempt) return fail("P0002", "Target unavailable");
    if (attempt.status !== "processing") return { data: { ...attempt }, error: null };
    const errorCode = args.p_error_code as string | null;
    const rows = args.p_reviews as Record<string, unknown>[];
    if (attempt.provider_request_id && errorCode !== null && !LOOKUP_CODES.includes(errorCode))
      return { data: { ...attempt }, error: null };
    const fault = this.finishFaults.shift();
    if (fault === "connection")
      return fail("08006", `connection to server at db.internal (${SECRET}) was lost`);
    if (errorCode !== null && rows.length)
      return fail("P0001", "Failed attempt cannot save reviews");
    if (errorCode === null && (!attempt.provider_request_id || !rows.length || !args.p_identity))
      return fail("P0001", "Missing verified completion");
    let saved = 0;
    if (errorCode === null) {
      // One transaction: a failure part-way through rolls back the rows already written.
      const snapshot = structuredClone(this.reviews);
      try {
        saved = this.merge(rows, typeof fault === "object" ? fault.midMergeAtRow : undefined);
      } catch {
        this.reviews = snapshot;
        return fail(
          "23514",
          'new row for relation "reviews" violates check constraint "reviews_rating_range"',
          `Failing row contains (${SECRET}, private review text).`,
        );
      }
    }
    Object.assign(attempt, {
      status: errorCode ? "failed" : "succeeded",
      finished_at: new Date().toISOString(),
      saved_count: saved,
      skipped_count: args.p_skipped_count,
      verified_identity: args.p_identity,
      error_code: errorCode,
      identity_basis: errorCode ? null : "expected_place_id",
    });
    return { data: { ...attempt }, error: null };
  }
}

let mockDb: FakeDatabase;
function mockDependencies() {
  return {
    writer: createIngestionAttemptWriter(mockDb.admin),
    storageApproved: true,
    recoveryUrl: (attemptId: string) =>
      `https://app.example.com/api/ingestion/provider-callback/${attemptId}?signature=${SECRET}`,
    retryDelay: async () => {},
  };
}

// ---------------------------------------------------------------------------------------------
// Provider network: a fake fetch serving synthetic Outscraper responses
// ---------------------------------------------------------------------------------------------
type ProviderReview = Record<string, unknown>;
type StartBehavior = "accept" | "reject" | "quota" | "timeout" | "unreachable";
type ResultBehavior =
  | { reviews: ProviderReview[]; placeId?: string }
  | "failure"
  | "timeout"
  | "malformed"
  | "unavailable";
let provider: { start: StartBehavior; result: ResultBehavior; startCalls: number; jobs: number };

const timeoutError = () =>
  Object.assign(new Error(`The operation timed out (${SECRET})`), { name: "TimeoutError" });
const providerBody = (status: number, text: string) =>
  new Response(`${text}; provider trace ${SECRET} at worker.js:42`, { status });

async function providerFetch(input: RequestInfo | URL) {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  if (url.pathname === "/google-maps-reviews") {
    provider.startCalls++;
    switch (provider.start) {
      case "accept":
        return Response.json({ id: `job-${++provider.jobs}`, status: "Pending" });
      case "reject":
        return providerBody(400, "invalid query");
      case "quota":
        return providerBody(429, "quota exceeded");
      case "timeout":
        throw timeoutError();
      case "unreachable":
        throw new TypeError(`fetch failed: connect ECONNREFUSED ${SECRET}`);
    }
  }
  const result = provider.result;
  if (result === "timeout") throw timeoutError();
  if (result === "unavailable") return providerBody(503, "upstream unavailable");
  if (result === "malformed") return new Response(`{"status": "Succ ${SECRET}`, { status: 200 });
  if (result === "failure") return Response.json({ status: "Failure", error: `boom ${SECRET}` });
  return Response.json({
    id: url.pathname.split("/").at(-1),
    status: "Success",
    data: result.reviews.map((review) => ({
      place_id: result.placeId ?? PLACE_ID,
      name: IDENTITY.businessName,
      google_id: "0x0:0x1",
      ...review,
    })),
  });
}

const review = (id: string, text: string, rating: number): ProviderReview => ({
  review_id: id,
  review_text: text,
  review_rating: rating,
  author_title: "Synthetic reviewer",
  review_timestamp: 1_790_000_000,
});

// ---------------------------------------------------------------------------------------------
// Requests and assertions
// ---------------------------------------------------------------------------------------------
const context = () => ({ params: Promise.resolve({ targetId: TARGET }) });
const request = (path: "reingest" | "refresh", signal?: AbortSignal) =>
  new NextRequest(`http://localhost/api/analysis-targets/${TARGET}/ingestion/${path}`, {
    method: "POST",
    signal,
  });
async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text), headers: response.headers };
}
const start = async (signal?: AbortSignal) =>
  read(await startRefresh(request("reingest", signal), context()));
const check = async () => read(await checkRefresh(request("refresh"), context()));

const SUMMARY_KEYS = [
  "errorCode",
  "finishedAt",
  "identityBasis",
  "providerBusinessName",
  "savedCount",
  "skippedCount",
  "startedAt",
  "state",
].sort();

/** Fixed copy only: no provider text, database detail, key, job id, attempt id, or stack. */
function expectSafe(result: { text: string; headers: Headers }) {
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(result.text).not.toContain(SECRET);
  expect(result.text).not.toMatch(/job-\d|attempt-\d|initial-job|worker\.js|violates|db\.internal/);
  const logged = JSON.stringify([
    jest.mocked(console.error).mock.calls,
    jest.mocked(console.info).mock.calls,
    jest.mocked(console.warn).mock.calls,
  ]);
  expect(logged).not.toContain(SECRET);
  expect(logged).not.toMatch(/private review text|Warm bread/);
}
function expectSafeError(
  result: { status: number; text: string; body: unknown; headers: Headers },
  status: number,
  code: string,
  message: string,
) {
  expect(result.status).toBe(status);
  expect(result.body).toEqual({ success: false, error: { code, message } });
  expectSafe(result);
}
function expectFailedSummary(
  result: {
    status: number;
    text: string;
    body: { data?: Record<string, unknown> };
    headers: Headers;
  },
  code: string,
) {
  expect(result.status).toBe(200);
  expect(Object.keys(result.body.data!).sort()).toEqual(SUMMARY_KEYS);
  expect(result.body.data).toMatchObject({ state: "failed", errorCode: code, savedCount: 0 });
  // The workspace shows this fixed message for the code; it never echoes provider text.
  expect(ingestionErrorMessage(code)).not.toContain(SECRET);
  expectSafe(result);
}

let knownGood: string;
const dataset = () => JSON.stringify(mockDb.reviews);
function expectDatasetUnchanged() {
  // Every stored field and row version: nothing inserted, rewritten, or removed.
  expect(dataset()).toBe(knownGood);
}
const lastSuccess = () =>
  mockDb.attempts.filter((attempt) => attempt.status === "succeeded").at(-1)!;

async function acceptedRefresh() {
  const accepted = await start();
  expect(accepted.status).toBe(202);
  expect(accepted.body.data.state).toBe("processing");
  return mockDb.latest()!;
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.OUTSCRAPER_API_KEY = API_KEY;
  mockDb = new FakeDatabase();
  mockDb.seedInitialCollection();
  knownGood = dataset();
  provider = { start: "accept", result: { reviews: [] }, startCalls: 0, jobs: 0 };
  global.fetch = jest.fn(providerFetch) as unknown as typeof fetch;
  jest.spyOn(console, "error").mockImplementation(() => {});
  jest.spyOn(console, "info").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.mocked(requireApiUser).mockResolvedValue({
    user: { id: OWNER, email: "owner@example.com" },
    response: null,
  } as never);
  jest.mocked(createSupabaseServerClient).mockResolvedValue({} as never);
  jest.mocked(getOwnedTargetOrThrow).mockResolvedValue({
    id: TARGET,
    ownerId: OWNER,
    name: "Known Good Bakery",
    platform: "google_maps",
    sourceUrl: SOURCE_URL,
    googlePlaceId: PLACE_ID,
    createdAt: "2026-11-01T00:00:00Z",
  });
  jest
    .mocked(getLatestAttempt)
    .mockImplementation(async () => (mockDb.latest() ? { ...mockDb.latest()! } : null));
  jest.mocked(getBoundAttempt).mockImplementation(async (_client, _owner, _target, jobId) => ({
    ...mockDb.attempts.find((attempt) => attempt.provider_request_id === jobId)!,
  }));
});
afterEach(() => {
  jest.restoreAllMocks();
  delete process.env.OUTSCRAPER_API_KEY;
});

// ---------------------------------------------------------------------------------------------
// Failures while starting a refresh (POST .../ingestion/reingest)
// ---------------------------------------------------------------------------------------------
describe("starting a refresh", () => {
  it.each([
    ["the provider rejects the request", "reject" as const, "PROVIDER_REJECTED"],
    ["the provider's usage limit is reached", "quota" as const, "PROVIDER_QUOTA"],
  ])(
    "%s: the failure is recorded, nothing is saved, and a retry can start",
    async (_c, behavior, code) => {
      provider.start = behavior;
      const result = await start();
      expectFailedSummary(result, code);
      expectDatasetUnchanged();
      expect(mockDb.latest()).toMatchObject({
        attempt_kind: "reingest",
        status: "failed",
        error_code: code,
        provider_request_id: null,
      });
      expect(lastSuccess().attempt_kind).toBe("initial");

      // The active-run slot was released: the next refresh starts.
      provider.start = "accept";
      expect((await start()).status).toBe(202);
      expect(provider.startCalls).toBe(2);
    },
  );

  it.each([
    ["times out", "timeout" as const],
    ["cannot be reached", "unreachable" as const],
  ])(
    "the provider %s: recorded as uncertain (a billing hold), never as a success, and nothing is saved",
    async (_c, behavior) => {
      provider.start = behavior;
      expectFailedSummary(await start(), "SUBMISSION_UNCERTAIN");
      expectDatasetUnchanged();
      // A hold blocks another paid start until the team reconciles it (S1-023); the dataset stays.
      expectSafeError(
        await start(),
        409,
        "REINGEST_BLOCKED",
        reingestErrorMessage("REINGEST_BLOCKED"),
      );
      expect(provider.startCalls).toBe(1);
      expectDatasetUnchanged();
    },
  );

  it("retries recording the failure after a transient storage error, without calling the provider again", async () => {
    provider.start = "reject";
    mockDb.finishFaults = ["connection"];
    expectFailedSummary(await start(), "PROVIDER_REJECTED");
    expect(mockDb.calls.filter((name) => name === "finish_ingestion_attempt")).toHaveLength(2);
    expect(provider.startCalls).toBe(1);
    expectDatasetUnchanged();
    // Recorded, so the slot is free again instead of becoming a hold.
    provider.start = "accept";
    expect((await start()).status).toBe(202);
  });

  it("when the failure cannot be recorded at all: a generic error, nothing saved, and the run fails closed", async () => {
    provider.start = "reject";
    mockDb.finishFaults = ["connection", "connection", "connection"];
    expectSafeError(
      await start(),
      500,
      "REINGEST_START_FAILED",
      reingestErrorMessage("REINGEST_START_FAILED"),
    );
    expect(mockDb.calls.filter((name) => name === "finish_ingestion_attempt")).toHaveLength(3);
    expect(provider.startCalls).toBe(1);
    expectDatasetUnchanged();
    expect(mockDb.latest()).toMatchObject({ status: "processing", provider_request_id: null });

    // While the unrecorded reservation is fresh, another refresh is refused (one active run)...
    expectSafeError(
      await start(),
      409,
      "REINGEST_IN_PROGRESS",
      reingestErrorMessage("REINGEST_IN_PROGRESS"),
    );
    // ...and after the binding window the status check ends it as uncertain, never as a success.
    mockDb.latest()!.started_at = new Date(Date.now() - 2 * 60_000).toISOString();
    expectFailedSummary(await check(), "SUBMISSION_UNCERTAIN");
    expect(provider.startCalls).toBe(1);
    expectDatasetUnchanged();
  });

  it("an aborted browser request changes nothing: the server finishes the reservation and saves nothing", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await start(controller.signal);
    expect(result.status).toBe(202);
    expect(mockDb.latest()).toMatchObject({ status: "processing", provider_request_id: "job-1" });
    expectDatasetUnchanged();
  });
});

// ---------------------------------------------------------------------------------------------
// Failures while checking a running refresh (POST .../ingestion/refresh)
// ---------------------------------------------------------------------------------------------
describe("completing a refresh", () => {
  it.each([
    ["the provider job failed", "failure" as const, "INGESTION_FAILED"],
    ["the provider returned no reviews", { reviews: [] }, "NO_REVIEWS"],
    [
      "every returned review failed validation",
      {
        reviews: [
          { review_id: "bad-1", review_text: "   ", review_rating: 5 },
          { review_id: "bad-2", review_text: "No rating", review_rating: null },
          { review_id: "bad-3", review_text: "Out of range", review_rating: 9 },
        ],
      },
      "NO_REVIEWS",
    ],
    [
      "the result is for a different business",
      { reviews: [review("x1", "Elsewhere", 5)], placeId: "ChIJSomewhereElse" },
      "SOURCE_IDENTITY_UNVERIFIED",
    ],
  ])(
    "%s: recorded as failed, the dataset is unchanged, and the slot is released",
    async (_c, result, code) => {
      const refresh = await acceptedRefresh();
      provider.result = result as ResultBehavior;
      expectFailedSummary(await check(), code);
      expectDatasetUnchanged();
      expect(refresh).toMatchObject({
        attempt_kind: "reingest",
        status: "failed",
        error_code: code,
      });
      expect(lastSuccess().attempt_kind).toBe("initial");
      // A replayed status check cannot change the terminal attempt or the dataset.
      provider.result = { reviews: [review("k9", "Late replay", 5)] };
      expectFailedSummary(await check(), code);
      expectDatasetUnchanged();
      expect((await start()).status).toBe(202);
    },
  );

  it.each([
    ["a provider timeout", "timeout" as const, "PROVIDER_TIMEOUT"],
    ["an unavailable provider", "unavailable" as const, "PROVIDER_UNAVAILABLE"],
    ["a malformed provider response", "malformed" as const, "RESULT_LOOKUP_UNAVAILABLE"],
    [
      "a result over the 50-review limit",
      { reviews: Array.from({ length: 51 }, (_, n) => review(`over-${n}`, `Review ${n}`, 4)) },
      "INGESTION_RESULT_LIMIT",
    ],
  ])(
    "%s: nothing is saved and the paid job is kept for a later check",
    async (_c, result, code) => {
      const refresh = await acceptedRefresh();
      provider.result = result as ResultBehavior;
      expectSafeError(await check(), 503, code, ingestionErrorMessage(code));
      expectDatasetUnchanged();
      expect(refresh.status).toBe("processing");
      expect(mockDb.calls).not.toContain("finish_ingestion_attempt");
    },
  );

  it("an error part-way through the merge rolls back every row; a later check completes once", async () => {
    const refresh = await acceptedRefresh();
    // Row 1 updates k1 and row 2 inserts k9 before row 3 fails.
    provider.result = {
      reviews: [
        review("k1", "Warm bread, edited", 4),
        review("k9", "Brand new pastry", 5),
        review("k10", "Another new one", 3),
      ],
    };
    mockDb.finishFaults = [{ midMergeAtRow: 2 }];
    expectSafeError(
      await check(),
      500,
      "INGESTION_REFRESH_FAILED",
      "We couldn't refresh the ingestion status. Please try again.",
    );
    expectDatasetUnchanged();
    // A storage error is not a provider failure: the result can still be read, so the attempt stays
    // processing (it holds the active-run slot) and is not charged a second time.
    expect(refresh).toMatchObject({ status: "processing", saved_count: 0 });
    expectSafeError(
      await start(),
      409,
      "REINGEST_IN_PROGRESS",
      reingestErrorMessage("REINGEST_IN_PROGRESS"),
    );

    const completed = await check();
    expect(completed.body.data).toMatchObject({ state: "succeeded", savedCount: 2 });
    expect(mockDb.reviews).toHaveLength(5);
    expect(mockDb.reviews.find((row) => row.source_review_id === "k1")).toMatchObject({
      review_text: "Warm bread, edited",
      version: 2,
    });
    expect(provider.startCalls).toBe(1);
  });

  it("when recording a provider failure errors, nothing changes and the next check records it", async () => {
    const refresh = await acceptedRefresh();
    provider.result = { reviews: [] };
    mockDb.finishFaults = ["connection"];
    expectSafeError(
      await check(),
      500,
      "INGESTION_REFRESH_FAILED",
      "We couldn't refresh the ingestion status. Please try again.",
    );
    expectDatasetUnchanged();
    expect(refresh.status).toBe("processing");
    expectFailedSummary(await check(), "NO_REVIEWS");
    expectDatasetUnchanged();
  });

  it("a partial result only adds: reviews it omits stay, and nothing is removed", async () => {
    await acceptedRefresh();
    // The response omits all three stored reviews (the provider gives no completeness signal).
    provider.result = { reviews: [review("k9", "Brand new", 5)] };
    const completed = await check();
    expect(completed.body.data).toMatchObject({ state: "succeeded", savedCount: 1 });
    const before = JSON.parse(knownGood) as StoredReview[];
    for (const stored of before) expect(mockDb.reviews).toContainEqual(stored);
    expect(mockDb.reviews).toHaveLength(before.length + 1);
  });
});
