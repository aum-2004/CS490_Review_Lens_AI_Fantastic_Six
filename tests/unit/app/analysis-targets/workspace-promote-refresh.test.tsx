import { Activity, type ReactNode } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ProtectedTargetWorkspace } from "@/components/analysis-targets/ProtectedTargetWorkspace";
import { ReviewQuestions } from "@/components/reviews/ReviewQuestions";

// Response list loading is independent of these ingestion/Q&A transport fixtures.
jest.mock("@/lib/api/review-responses", () => ({ loadReviewResponses: async () => [] }));
import { requirePageUser } from "@/services/auth/access-control";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getOwnedTargetOrThrow } from "@/services/analysis-targets/target-ownership";
import { listAnalysisTargets } from "@/services/analysis-targets/list-analysis-targets";
import { createSupabaseReviewStore } from "@/services/reviews/supabase-review-store";
import { getReviewSummary } from "@/services/reviews/review-summary";
import { ingestionEnabled, ingestionStorageApproved } from "@/services/ingestion/ingestion-runtime";
import { ingestionRecoveryConfigured } from "@/services/ingestion/ingestion-recovery";
import {
  getLatestAttempt,
  type IngestionAttemptRow,
} from "@/services/ingestion/ingestion-attempt-repository";
import type { Review } from "@/services/reviews/review-service";

// S3-010: after a successful refresh, the open workspace shows the accumulated current dataset in
// the summary, the review browser, and the Q&A scope without a reload, and keeps the browser's
// filters and a shown answer. A failed refresh keeps showing the last good dataset.
jest.mock("@/services/auth/access-control", () => ({ requirePageUser: jest.fn() }));
jest.mock("@/components/reviews/ReviewQuestions", () => {
  const actual = jest.requireActual("@/components/reviews/ReviewQuestions");
  return { ...actual, ReviewQuestions: jest.fn(actual.ReviewQuestions) };
});
jest.mock("@/services/analysis-targets/list-analysis-targets", () => ({
  listAnalysisTargets: jest.fn(),
}));
jest.mock("@/services/ingestion/ingestion-recovery", () => ({
  ingestionRecoveryConfigured: jest.fn(),
}));
jest.mock("@/services/ingestion/ingestion-attempt-repository", () => ({
  ...jest.requireActual("@/services/ingestion/ingestion-attempt-repository"),
  getLatestAttempt: jest.fn(),
}));
jest.mock("@/services/ingestion/ingestion-runtime", () => ({
  ingestionEnabled: jest.fn(),
  ingestionStorageApproved: jest.fn(),
}));
const mockRouter = { replace: jest.fn(), refresh: jest.fn() };
jest.mock("next/navigation", () => ({ useRouter: () => mockRouter }));
jest.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock("@/services/analysis-targets/target-ownership", () => ({
  ...jest.requireActual("@/services/analysis-targets/target-ownership"),
  getOwnedTargetOrThrow: jest.fn(),
}));
jest.mock("@/services/reviews/supabase-review-store", () => ({
  createSupabaseReviewStore: jest.fn(),
}));
jest.mock("@/services/reviews/review-summary", () => ({ getReviewSummary: jest.fn() }));
jest.mock("@/components/shared/AccountMenu", () => ({ AccountMenu: () => <span>Account</span> }));
jest.mock("@/components/analysis-targets/RetryTargetsButton", () => ({
  RetryTargetsButton: () => <button>Try again</button>,
}));

const TARGET = "owned-target";
const OTHER_TARGET = "other-target";
const R1 = "11111111-1111-4111-8111-111111111111";
const R2 = "22222222-2222-4222-8222-222222222222";
const R3 = "33333333-3333-4333-8333-333333333333";
const R4 = "44444444-4444-4444-8444-444444444444";
const R5 = "55555555-5555-4555-8555-555555555555";
const DEFINITION = "It is the deduplicated union of every review collected for Bakery so far.";

function review(id: string, rating: number, text: string, targetId = TARGET): Review {
  return {
    id,
    analysisTargetId: targetId,
    rating,
    text,
    reviewerName: null,
    reviewDate: "2026-11-01T10:00:00Z",
  } as Review;
}
const before = [
  review(R1, 5, "Flaky croissants, original wording"),
  review(R2, 4, "Strong coffee"),
  review(R3, 2, "Slow service at lunch"),
];
// The merged dataset after a partial refresh: R1 edited in place (same id), R2 unchanged, R3 kept
// although the provider didn't return it, R4 and R5 new.
const after = [
  review(R1, 5, "Flaky croissants, edited by the reviewer"),
  before[1],
  before[2],
  review(R4, 5, "New: great pastries"),
  review(R5, 1, "New: cold tea"),
];

const firstRun: IngestionAttemptRow = {
  id: "attempt-initial",
  analysis_target_id: TARGET,
  owner_id: "verified-user",
  source_url: "https://www.google.com/maps/place/Bakery",
  submitted_query: "ChIJSynthetic",
  query_kind: "place_id",
  expected_place_id: "ChIJSynthetic",
  provider_request_id: "synthetic-job",
  status: "succeeded",
  started_at: "2026-11-20T12:00:00Z",
  finished_at: "2026-11-20T12:01:00Z",
  saved_count: 3,
  skipped_count: 0,
  error_code: null,
  identity_basis: "expected_place_id",
  verified_identity: { placeId: "ChIJSynthetic", businessName: "Bakery" },
};
const refreshDone: IngestionAttemptRow = {
  ...firstRun,
  id: "attempt-refresh",
  provider_request_id: "synthetic-refresh-job",
  started_at: "2026-11-27T09:00:00Z",
  finished_at: "2026-11-27T09:01:00Z",
  saved_count: 2,
};
const refreshFailed: IngestionAttemptRow = {
  ...refreshDone,
  status: "failed",
  saved_count: 0,
  error_code: "NO_REVIEWS",
  identity_basis: null,
  verified_identity: null,
};

function summaryOf(row: IngestionAttemptRow) {
  return {
    state: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    savedCount: row.saved_count,
    skippedCount: row.skipped_count,
    errorCode: row.error_code,
    identityBasis: row.identity_basis,
    providerBusinessName: null,
  };
}
const processing = {
  ...summaryOf(refreshDone),
  state: "processing",
  finishedAt: null,
  savedCount: 0,
  identityBasis: null,
};

/** What the database currently holds; each server render reads it again, like router.refresh. */
const server = {
  user: "verified-user",
  reviews: before as Review[],
  latest: firstRun as IngestionAttemptRow | null,
  lastSuccess: firstRun as IngestionAttemptRow | null,
};

/** The RLS session client: last-successful-attempt and attempt-kind reads. */
function sessionClient() {
  return {
    from: jest.fn(() => {
      let succeededOnly = false;
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "order", "limit"]) chain[method] = () => chain;
      chain.eq = (column: string, value: unknown) => {
        if (column === "status" && value === "succeeded") succeededOnly = true;
        return chain;
      };
      chain.maybeSingle = async () => ({
        data: succeededOnly
          ? server.lastSuccess
          : server.latest && { ...server.latest, attempt_kind: "reingest" },
        error: null,
      });
      return chain;
    }),
  };
}

type Deferred = { resolve: (response: Response) => void; signal?: AbortSignal | null };
const pendingPolls: Deferred[] = [];
let pollResult: Record<string, unknown> | "deferred" = summaryOf(refreshDone);
const questionBodies: unknown[] = [];

function json(status: number, body: unknown) {
  return { ok: status < 400, status, json: async () => body } as Response;
}
function routedFetch(url: string, init?: RequestInit): Promise<Response> {
  if (url.endsWith("/ingestion/reingest")) {
    return Promise.resolve(json(202, { success: true, data: processing }));
  }
  if (url.endsWith("/ingestion/refresh")) {
    if (pollResult === "deferred") {
      return new Promise((resolve) => pendingPolls.push({ resolve, signal: init?.signal }));
    }
    return Promise.resolve(json(200, { success: true, data: pollResult }));
  }
  if (url.endsWith("/questions") && init?.method === "POST") {
    questionBodies.push(JSON.parse(String(init.body)));
    return Promise.resolve(
      json(200, {
        success: true,
        data: {
          targetId: TARGET,
          outcome: "answered",
          answer: `Customers praise the croissants [${R1}] but mention slow lunches [${R3}].`,
          citedReviewIds: [R1, R3],
        },
      }),
    );
  }
  // Anything else (for example a Q&A history read) is not part of this scenario.
  return Promise.resolve(json(404, { success: false, error: { code: "NOT_FOUND" } }));
}

beforeEach(() => {
  jest.clearAllMocks();
  pendingPolls.length = 0;
  questionBodies.length = 0;
  pollResult = summaryOf(refreshDone);
  Object.assign(server, {
    user: "verified-user",
    reviews: before,
    latest: firstRun,
    lastSuccess: firstRun,
  });
  jest.mocked(ingestionEnabled).mockReturnValue(true);
  jest.mocked(ingestionStorageApproved).mockReturnValue(true);
  jest.mocked(ingestionRecoveryConfigured).mockReturnValue(true);
  global.fetch = jest.fn(routedFetch) as unknown as typeof fetch;
  jest.spyOn(console, "error").mockImplementation(() => {});
  jest.mocked(requirePageUser).mockImplementation(async () => ({ id: server.user, email: null }));
  jest.mocked(createSupabaseServerClient).mockImplementation(async () => sessionClient() as never);
  jest.mocked(getOwnedTargetOrThrow).mockImplementation(async (_client, targetId) => ({
    id: targetId,
    ownerId: server.user,
    name: targetId === TARGET ? "Bakery" : "Cafe",
    platform: "google_maps",
    sourceUrl: "https://www.google.com/maps/place/Bakery",
    googlePlaceId: "ChIJSynthetic",
    createdAt: "2026-11-01T00:00:00Z",
  }));
  jest.mocked(createSupabaseReviewStore).mockReturnValue({
    listReviews: async (targetId: string) =>
      targetId === TARGET ? server.reviews : [review(R2, 3, "Cafe review", OTHER_TARGET)],
  } as never);
  jest.mocked(listAnalysisTargets).mockResolvedValue([]);
  jest.mocked(getLatestAttempt).mockImplementation(async () => server.latest);
  // The real summary is an aggregate over the persisted rows (get_review_summary); derive it the
  // same way from what the fake database holds right now.
  jest.mocked(getReviewSummary).mockImplementation(async (_store, _client, _user, targetId) => {
    const rows = targetId === TARGET ? server.reviews : [];
    return {
      targetId,
      reviewCount: rows.length,
      averageRating: rows.length ? rows.reduce((sum, r) => sum + r.rating, 0) / rows.length : null,
      ingestionStatus: server.latest?.status ?? null,
      skippedCount: server.latest?.skipped_count ?? null,
    };
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function serverRender(targetId = TARGET) {
  return ProtectedTargetWorkspace({ params: Promise.resolve({ targetId }) });
}
function summaryCard() {
  return screen.getByRole("heading", { name: "Review summary" }).closest("section")!;
}
function summaryMetric(label: string) {
  return within(summaryCard()).getByText(label).nextElementSibling;
}
function savedList() {
  return screen.getByRole("list", { name: "Saved reviews" });
}
function browserNote() {
  return screen.getByText(/^Browsing the current dataset/);
}
function answerRegion() {
  return screen.getByRole("list", { name: "Supporting Reviews" });
}
function lastQuestionsProps() {
  return jest.mocked(ReviewQuestions).mock.calls.at(-1)![0];
}
async function applyMinimumRating(value: string) {
  fireEvent.change(screen.getByLabelText("Minimum rating"), { target: { value } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply filters" })));
}
async function ask(question: string) {
  fireEvent.change(screen.getByRole("textbox", { name: /Question/ }), {
    target: { value: question },
  });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Ask question" })));
}
async function startRefreshAndFinishPoll() {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh reviews" })));
  expect(global.fetch).toHaveBeenCalledWith(
    `/api/analysis-targets/${TARGET}/ingestion/reingest`,
    expect.objectContaining({ method: "POST" }),
  );
  await act(async () => {
    jest.advanceTimersByTime(5000);
  });
}

it("shows the accumulated dataset everywhere after a successful refresh, without a reload", async () => {
  jest.useFakeTimers();
  const view = render(await serverRender());
  expect(summaryMetric("Reviews saved")).toHaveTextContent(/^3$/);
  expect(summaryMetric("Average rating")).toHaveTextContent("3.7 / 5");

  // The user narrows the browser and gets an answer citing R1 and R3 before refreshing.
  await applyMinimumRating("4");
  expect(screen.getByLabelText("Active filters")).toHaveTextContent("Min rating: 4");
  expect(within(savedList()).queryByText("Slow service at lunch")).not.toBeInTheDocument();
  await ask("What do customers say?");
  expect(answerRegion()).toHaveTextContent("Flaky croissants, original wording");
  expect(answerRegion()).toHaveTextContent("Slow service at lunch");

  await startRefreshAndFinishPoll();
  // The terminal poll result asks the server for fresh data; nothing has been re-rendered yet.
  expect(mockRouter.refresh).toHaveBeenCalledTimes(1);

  // The merge committed: router.refresh re-runs the server component against the new rows.
  Object.assign(server, { reviews: after, latest: refreshDone, lastSuccess: refreshDone });
  view.rerender(await serverRender());

  // (1)+(5) Summary: the accumulated dataset (5 = 3 kept + 2 new), not the refresh's own count.
  expect(summaryMetric("Reviews saved")).toHaveTextContent(/^5$/);
  expect(summaryMetric("Average rating")).toHaveTextContent("3.4 / 5");
  expect(summaryCard()).toHaveTextContent(`These figures cover the current dataset. ${DEFINITION}`);
  expect(summaryCard()).toHaveTextContent(
    "The last successful collection (2026-11-27 09:01:00 UTC) added 2 reviews new to this dataset.",
  );
  const panel = screen.getByRole("region", { name: "Target ingestion" });
  expect(panel).toHaveTextContent("Last completed run: 2 reviews saved.");
  expect(panel).toHaveTextContent(
    "Only reviews new to this target's dataset count as saved. Reviews already collected are kept and not counted again.",
  );
  expect(screen.getByRole("region", { name: "Refresh reviews" })).toHaveTextContent(
    "Current dataset: 5 reviews.",
  );

  // (2) Browser: current rows, with the user's filter still applied to them.
  expect(browserNote()).toHaveTextContent(`Browsing the current dataset: 5 reviews. ${DEFINITION}`);
  expect(screen.getByLabelText("Active filters")).toHaveTextContent("Min rating: 4");
  expect(screen.getByLabelText("Minimum rating")).toHaveValue(4);
  expect(screen.getByText("3 matching reviews")).toBeInTheDocument();
  const list = savedList();
  expect(within(list).getByText("Flaky croissants, edited by the reviewer")).toBeInTheDocument();
  expect(within(list).getByText("New: great pastries")).toBeInTheDocument();
  expect(within(list).queryByText("Flaky croissants, original wording")).not.toBeInTheDocument();
  expect(within(list).queryByText("New: cold tea")).not.toBeInTheDocument();

  // (3) Q&A scope: the current rows; the shown answer stays, and its citations resolve to the
  // same review ids, now showing the current stored text. The browser filter (min rating 4) neither
  // hides R3 nor adds R4/R5 to the cited evidence.
  expect(lastQuestionsProps().reviews).toHaveLength(5);
  expect(lastQuestionsProps().reviewsAvailable).toBe(true);
  const cited = within(answerRegion()).getAllByRole("listitem");
  expect(cited).toHaveLength(2);
  expect(cited[0]).toHaveTextContent("[1] 5 out of 5Flaky croissants, edited by the reviewer");
  expect(cited[1]).toHaveTextContent("[2] 2 out of 5Slow service at lunch");
  expect(answerRegion()).not.toHaveTextContent(/New: /);

  // A question asked now sends only the question: the server rebuilds the context from the
  // persisted rows at ask time (review-context-current-dataset.test.ts), never from page state.
  await ask("Anything new?");
  expect(questionBodies.at(-1)).toEqual({ question: "Anything new?" });
});

it("keeps showing the last good dataset after a failed refresh", async () => {
  jest.useFakeTimers();
  pollResult = summaryOf(refreshFailed);
  const view = render(await serverRender());
  await applyMinimumRating("4");
  await ask("What do customers say?");

  await startRefreshAndFinishPoll();
  expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
  // A failed completion saves nothing (finish_ingestion_attempt refuses reviews on failure).
  Object.assign(server, { latest: refreshFailed, lastSuccess: firstRun });
  view.rerender(await serverRender());

  expect(summaryMetric("Reviews saved")).toHaveTextContent(/^3$/);
  expect(summaryMetric("Average rating")).toHaveTextContent("3.7 / 5");
  expect(summaryCard()).toHaveTextContent(
    "The last successful collection (2026-11-20 12:01:00 UTC) added 3 reviews new to this dataset.",
  );
  expect(summaryCard()).toHaveTextContent(
    "The last refresh didn't finish, so the current dataset is unchanged.",
  );
  expect(browserNote()).toHaveTextContent(`Browsing the current dataset: 3 reviews. ${DEFINITION}`);
  expect(screen.getByLabelText("Active filters")).toHaveTextContent("Min rating: 4");
  expect(within(savedList()).getByText("Flaky croissants, original wording")).toBeInTheDocument();
  expect(answerRegion()).toHaveTextContent("Flaky croissants, original wording");
  expect(lastQuestionsProps().reviews).toHaveLength(3);
  expect(screen.getByRole("button", { name: "Ask question" })).toBeEnabled();
});

it("describes a running refresh as not yet changing the current dataset", async () => {
  server.latest = { ...refreshDone, status: "processing", finished_at: null, saved_count: 0 };
  render(await serverRender());
  expect(summaryMetric("Reviews saved")).toHaveTextContent(/^3$/);
  expect(summaryCard()).toHaveTextContent(
    "A refresh is running. These figures stay on the current dataset until it finishes successfully.",
  );
  expect(browserNote()).toHaveTextContent("Browsing the current dataset: 3 reviews.");
});

it("shows no browser note for an empty dataset", async () => {
  Object.assign(server, { reviews: [], latest: null, lastSuccess: null });
  render(await serverRender());
  expect(screen.queryByText(/^Browsing the current dataset/)).not.toBeInTheDocument();
  expect(summaryCard()).toHaveTextContent(`These figures cover the current dataset. ${DEFINITION}`);
  expect(summaryCard()).not.toHaveTextContent("The last successful collection");
});

it("renders the target name in the dataset wording as text, not markup", async () => {
  jest.mocked(getOwnedTargetOrThrow).mockImplementation(async (_client, targetId) => ({
    id: targetId,
    ownerId: server.user,
    name: "<img src=x onerror=alert(1)>",
    platform: "google_maps",
    sourceUrl: "https://www.google.com/maps/place/Bakery",
    googlePlaceId: "ChIJSynthetic",
    createdAt: "2026-11-01T00:00:00Z",
  }));
  const { container } = render(await serverRender());
  expect(browserNote()).toHaveTextContent("collected for <img src=x onerror=alert(1)> so far.");
  expect(container.querySelector("img")).toBeNull();
});

// ---------------------------------------------------------------------------------------------
// The refresh path's late-response guards still hold now that the provider is not remounted on a
// new run: a poll answer that arrives after the user left never refreshes or updates the page.
// ---------------------------------------------------------------------------------------------
function inActivity(mode: "visible" | "hidden", tree: ReactNode) {
  return <Activity mode={mode}>{tree}</Activity>;
}

async function startRefreshWithPendingPoll() {
  pollResult = "deferred";
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh reviews" })));
  await act(async () => {
    jest.advanceTimersByTime(5000);
  });
  expect(pendingPolls).toHaveLength(1);
}

it.each([
  ["target change", async () => serverRender(OTHER_TARGET)],
  [
    "account change",
    async () => {
      server.user = "other-user";
      return serverRender();
    },
  ],
])("ignores a late refresh result after a %s and keeps the new scope clean", async (_c, next) => {
  jest.useFakeTimers();
  const view = render(await serverRender());
  await applyMinimumRating("4");
  await startRefreshWithPendingPoll();

  view.rerender(await next());
  // The new scope starts from its own server data: no inherited filters or refresh state.
  expect(screen.queryByLabelText("Active filters")).not.toBeInTheDocument();
  const header = screen.getByText("Google Maps", { selector: "p" }).parentElement!;
  expect(header).toHaveTextContent("Ingested");

  await act(async () =>
    pendingPolls[0].resolve(json(200, { success: true, data: summaryOf(refreshDone) })),
  );
  expect(mockRouter.refresh).not.toHaveBeenCalled();
  expect(mockRouter.replace).not.toHaveBeenCalled();
  expect(header).toHaveTextContent("Ingested");
  expect(header).not.toHaveTextContent("Updating ingestion…");
});

it("ignores a poll result that lands while hidden and resumes after Activity restore", async () => {
  jest.useFakeTimers();
  const tree = await serverRender();
  const view = render(inActivity("visible", tree));
  await applyMinimumRating("4");
  await startRefreshWithPendingPoll();

  await act(async () => view.rerender(inActivity("hidden", tree)));
  await act(async () =>
    pendingPolls[0].resolve(json(200, { success: true, data: summaryOf(refreshDone) })),
  );
  expect(mockRouter.refresh).not.toHaveBeenCalled();

  // Restored: the panel polls the still-running refresh again and only then refreshes the page.
  pollResult = summaryOf(refreshDone);
  await act(async () => view.rerender(inActivity("visible", tree)));
  await act(async () => {
    jest.advanceTimersByTime(5000);
  });
  expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
  Object.assign(server, { reviews: after, latest: refreshDone, lastSuccess: refreshDone });
  await act(async () => view.rerender(inActivity("visible", await serverRender())));
  expect(summaryMetric("Reviews saved")).toHaveTextContent(/^5$/);
  expect(screen.getByLabelText("Active filters")).toHaveTextContent("Min rating: 4");
});
