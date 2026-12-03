import { Activity } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ProtectedTargetWorkspace } from "@/components/analysis-targets/ProtectedTargetWorkspace";

// Response list loading is independent of the refresh transport fixtures under test.
jest.mock("@/lib/api/review-responses", () => ({ loadReviewResponses: async () => [] }));
import { requirePageUser } from "@/services/auth/access-control";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  getOwnedTargetOrThrow,
  TargetNotFoundError,
} from "@/services/analysis-targets/target-ownership";
import { listAnalysisTargets } from "@/services/analysis-targets/list-analysis-targets";
import { createSupabaseReviewStore } from "@/services/reviews/supabase-review-store";
import { getReviewSummary } from "@/services/reviews/review-summary";
import { ingestionEnabled, ingestionStorageApproved } from "@/services/ingestion/ingestion-runtime";
import { ingestionRecoveryConfigured } from "@/services/ingestion/ingestion-recovery";
import { ingestionErrorMessage } from "@/services/ingestion/ingestion-state";
import {
  getLatestAttempt,
  type IngestionAttemptRow,
} from "@/services/ingestion/ingestion-attempt-repository";

// S3-012 (S3-BR-016): after a failed refresh the last known-good dataset stays the current, usable
// dataset; the workspace says so without calling the analysis itself failed, and the failure state
// never reaches another analysis or account.
jest.mock("@/services/auth/access-control", () => ({ requirePageUser: jest.fn() }));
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
  RetryTargetsButton: () => <button>Reload</button>,
}));
jest.mock("@/components/reviews/QaHistory", () => ({ QaHistory: () => null }));

const BAKERY = "bakery-target";
const CAFE = "cafe-target";
type Review = {
  id: string;
  analysisTargetId: string;
  rating: number;
  text: string;
  reviewerName: string | null;
  reviewDate: string | null;
};
const review = (targetId: string, n: number, rating: number, text: string): Review => ({
  id: `${n}${n}${n}${n}${n}${n}${n}${n}-${n}${n}${n}${n}-4${n}${n}${n}-8${n}${n}${n}-${String(n).repeat(12)}`,
  analysisTargetId: targetId,
  rating,
  text,
  reviewerName: null,
  reviewDate: null,
});
const bakeryReviews = [
  review(BAKERY, 1, 5, "Known good croissant review"),
  review(BAKERY, 2, 2, "Known good slow queue review"),
];
const cafeReviews = [review(CAFE, 3, 4, "Cafe flat white review")];

function attempt(targetId: string, overrides: Partial<IngestionAttemptRow>): IngestionAttemptRow {
  return {
    id: `attempt-${targetId}`,
    analysis_target_id: targetId,
    owner_id: "verified-user",
    source_url: `https://www.google.com/maps/place/${targetId}`,
    submitted_query: "ChIJSynthetic",
    query_kind: "place_id",
    expected_place_id: "ChIJSynthetic",
    provider_request_id: "synthetic-job",
    status: "succeeded",
    started_at: "2026-11-20T12:00:00Z",
    finished_at: "2026-11-20T12:01:00Z",
    saved_count: 2,
    skipped_count: 0,
    error_code: null,
    identity_basis: "expected_place_id",
    verified_identity: { placeId: "ChIJSynthetic", businessName: targetId },
    ...overrides,
  };
}
const bakerySuccess = attempt(BAKERY, {});
const bakeryRefreshFailed = attempt(BAKERY, {
  id: "attempt-refresh",
  status: "failed",
  started_at: "2026-11-27T09:00:00Z",
  finished_at: "2026-11-27T09:01:00Z",
  saved_count: 0,
  error_code: "NO_REVIEWS",
  identity_basis: null,
  verified_identity: null,
});
const cafeSuccess = attempt(CAFE, { saved_count: 1 });

type Kind = "initial" | "reingest";
/** What the server reads on each render (and after each router.refresh()). */
let server: {
  user: string;
  latest: Record<string, IngestionAttemptRow | null>;
  lastSuccess: Record<string, IngestionAttemptRow | null | "unreadable">;
  kind: Record<string, Kind | "unreadable">;
  reviews: Record<string, Review[]>;
};

/** RLS session client for the two attempt reads (last success, latest kind). */
function sessionClient() {
  return {
    from: jest.fn(() => {
      let succeededOnly = false;
      let target = "";
      let owner = "";
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "order", "limit"]) chain[method] = () => chain;
      chain.eq = (column: string, value: string) => {
        if (column === "status" && value === "succeeded") succeededOnly = true;
        if (column === "analysis_target_id") target = value;
        if (column === "owner_id") owner = value;
        return chain;
      };
      chain.maybeSingle = async () => {
        if (owner !== server.user) return { data: null, error: null };
        const read = succeededOnly
          ? server.lastSuccess[target]
          : server.kind[target] === "unreadable"
            ? "unreadable"
            : server.latest[target]
              ? { ...server.latest[target], attempt_kind: server.kind[target] }
              : null;
        return read === "unreadable" || read === undefined
          ? { data: null, error: { message: "synthetic read failure" } }
          : { data: read, error: null };
      };
      return chain;
    }),
  };
}

const workspace = (targetId = BAKERY) =>
  ProtectedTargetWorkspace({ params: Promise.resolve({ targetId }) });

function persistedRefreshFailure() {
  server.latest[BAKERY] = bakeryRefreshFailed;
  server.lastSuccess[BAKERY] = bakerySuccess;
  server.kind[BAKERY] = "reingest";
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useRealTimers();
  server = {
    user: "verified-user",
    latest: { [BAKERY]: bakerySuccess, [CAFE]: cafeSuccess },
    lastSuccess: { [BAKERY]: bakerySuccess, [CAFE]: cafeSuccess },
    kind: {},
    reviews: { [BAKERY]: [...bakeryReviews], [CAFE]: [...cafeReviews] },
  };
  jest.mocked(ingestionEnabled).mockReturnValue(true);
  jest.mocked(ingestionStorageApproved).mockReturnValue(true);
  jest.mocked(ingestionRecoveryConfigured).mockReturnValue(true);
  global.fetch = jest.fn();
  jest.spyOn(console, "error").mockImplementation(() => {});
  jest.mocked(requirePageUser).mockImplementation(async () => ({ id: server.user, email: null }));
  jest.mocked(createSupabaseServerClient).mockImplementation(async () => sessionClient() as never);
  jest.mocked(getOwnedTargetOrThrow).mockImplementation(async (_client, targetId) => {
    if (!(targetId in server.reviews)) throw new TargetNotFoundError();
    return {
      id: targetId,
      ownerId: server.user,
      name: targetId === BAKERY ? "Bakery" : "Cafe",
      platform: "google_maps",
      sourceUrl: `https://www.google.com/maps/place/${targetId}`,
      googlePlaceId: "ChIJSynthetic",
      createdAt: "2026-11-01T00:00:00Z",
    };
  });
  jest.mocked(listAnalysisTargets).mockResolvedValue([]);
  jest.mocked(createSupabaseReviewStore).mockReturnValue({
    listReviews: async (targetId: string) => server.reviews[targetId].map((row) => ({ ...row })),
  } as never);
  jest
    .mocked(getLatestAttempt)
    .mockImplementation(async (_client, _owner, targetId) => server.latest[targetId] ?? null);
  jest.mocked(getReviewSummary).mockImplementation(async (_store, _client, _owner, targetId) => {
    const rows = server.reviews[targetId];
    const latest = server.latest[targetId];
    return {
      targetId,
      reviewCount: rows.length,
      averageRating: rows.length
        ? rows.reduce((sum, row) => sum + row.rating, 0) / rows.length
        : null,
      ingestionStatus: latest?.status ?? null,
      skippedCount: latest?.skipped_count ?? null,
    };
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// ---------------------------------------------------------------------------------------------
// Queries and responses
// ---------------------------------------------------------------------------------------------
const REINGEST = `/api/analysis-targets/${BAKERY}/ingestion/reingest`;
const START = `/api/analysis-targets/${BAKERY}/ingestion`;
const STATUS = `/api/analysis-targets/${BAKERY}/ingestion/refresh`;
const FAILED_REFRESH_COPY = "The last refresh didn't finish";
const PANEL_REFRESH_COPY =
  "This was a refresh of reviews already collected for this target. They are unchanged and still available.";

const header = () => screen.getByText("Google Maps", { selector: "p" }).parentElement!;
const summaryCard = () => screen.getByRole("region", { name: "Review summary" });
const refreshCard = () => screen.getByRole("region", { name: "Refresh reviews" });
const ingestionPanel = () => screen.getByRole("region", { name: "Target ingestion" });
const savedList = () => screen.getByRole("list", { name: "Saved reviews" });
const summaryMetric = (label: string) =>
  within(summaryCard()).getByText(label, { selector: "dt" }).nextElementSibling!;
const tryAgain = () => within(ingestionPanel()).getByRole("button", { name: "Try again" });

function summary(state: string, extra: Record<string, unknown> = {}) {
  return {
    state,
    startedAt: "2026-11-27T10:00:00Z",
    finishedAt: state === "processing" ? null : "2026-11-27T10:01:00Z",
    savedCount: 0,
    skippedCount: 0,
    errorCode: null,
    identityBasis: null,
    providerBusinessName: null,
    ...extra,
  };
}
const ok = (status: number, data: unknown) =>
  ({ ok: true, status, json: async () => ({ success: true, data }) }) as Response;
const refused = (status: number, code: string) =>
  ({
    ok: false,
    status,
    json: async () => ({ success: false, error: { code, message: "server copy is not shown" } }),
  }) as Response;

function expectKnownGoodDatasetUsable(count = 2) {
  expect(within(savedList()).getByText("Known good croissant review")).toBeVisible();
  expect(within(savedList()).getByText("Known good slow queue review")).toBeVisible();
  expect(summaryMetric("Reviews saved")).toHaveTextContent(new RegExp(`^${count}$`));
  expect(screen.getByRole("button", { name: "Ask question" })).toBeEnabled();
  expect(screen.getByRole("link", { name: "Export reviews as CSV" })).toHaveAttribute(
    "href",
    `/api/analysis-targets/${BAKERY}/reviews/export`,
  );
  for (const name of ["Save as new analysis", "Rename analysis", "Delete analysis"])
    expect(screen.getByRole("button", { name })).toBeEnabled();
}
function expectNoFailureState() {
  expect(document.body).not.toHaveTextContent(FAILED_REFRESH_COPY);
  expect(document.body).not.toHaveTextContent("Refresh failed");
  expect(screen.queryByText(PANEL_REFRESH_COPY, { exact: false })).not.toBeInTheDocument();
}
async function advancePoll() {
  await act(async () => {
    jest.advanceTimersByTime(5000);
  });
}

// ---------------------------------------------------------------------------------------------
// The persisted failure state
// ---------------------------------------------------------------------------------------------
it("keeps the last known-good dataset current and usable after a failed refresh, and says so", async () => {
  persistedRefreshFailure();
  render(await workspace());

  // Target level: the dataset is intact, so the analysis is not "Failed".
  expect(header()).toHaveTextContent("Refresh failed");
  expect(within(header()).queryByText("Failed")).not.toBeInTheDocument();
  expect(within(summaryCard()).getByText("Refresh failed")).toBeInTheDocument();
  expect(summaryCard()).toHaveTextContent(
    "The last refresh didn't finish, so the current dataset is unchanged.",
  );
  expect(summaryCard()).toHaveTextContent(
    "The last successful collection (2026-11-20 12:01:00 UTC) added 2 reviews new to this dataset.",
  );
  expect(summaryMetric("Average rating")).toHaveTextContent("3.5 / 5");
  // Attempt level: the Ingestion panel still reports that run as failed, with a fixed reason.
  expect(within(ingestionPanel()).getByText("Failed")).toBeInTheDocument();
  expect(within(ingestionPanel()).getByRole("alert")).toHaveTextContent(
    ingestionErrorMessage("NO_REVIEWS"),
  );
  expect(ingestionPanel()).toHaveTextContent(
    `${PANEL_REFRESH_COPY} Try again starts a new refresh.`,
  );
  expect(within(refreshCard()).getByRole("alert")).toHaveTextContent(
    `${FAILED_REFRESH_COPY}. ${ingestionErrorMessage("NO_REVIEWS")} Your previously collected reviews are unchanged.`,
  );
  expect(refreshCard()).toHaveTextContent("Current dataset: 2 reviews.");
  expectKnownGoodDatasetUsable();

  // Filters still work over the known-good dataset.
  fireEvent.change(screen.getByLabelText("Minimum rating"), { target: { value: "4" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply filters" })));
  expect(within(savedList()).getByText("Known good croissant review")).toBeVisible();
  expect(within(savedList()).queryByText("Known good slow queue review")).not.toBeInTheDocument();
});

it("labels the header and summary alike when only the persisted refresh kind is readable", async () => {
  persistedRefreshFailure();
  server.lastSuccess[BAKERY] = "unreadable";
  render(await workspace());
  expect(header()).toHaveTextContent("Refresh failed");
  expect(within(summaryCard()).getByText("Refresh failed")).toBeInTheDocument();
  expect(within(summaryCard()).queryByText("Failed")).not.toBeInTheDocument();
  expectKnownGoodDatasetUsable();
});

it("still labels a failed first collection (no dataset) as Failed", async () => {
  server.latest[BAKERY] = { ...bakeryRefreshFailed, id: "attempt-first" };
  server.lastSuccess[BAKERY] = null;
  server.kind[BAKERY] = "initial";
  server.reviews[BAKERY] = [];
  render(await workspace());
  expect(within(header()).getByText("Failed")).toBeInTheDocument();
  expect(header()).not.toHaveTextContent("Refresh failed");
  expect(screen.queryByRole("region", { name: "Refresh reviews" })).not.toBeInTheDocument();
});

it("does not claim a retained dataset when the failed run's kind is unknown, and posts nothing", async () => {
  persistedRefreshFailure();
  server.lastSuccess[BAKERY] = "unreadable";
  server.kind[BAKERY] = "unreadable";
  render(await workspace());
  expect(within(header()).getByText("Failed")).toBeInTheDocument();
  expect(tryAgain()).toBeDisabled();
  await act(async () => fireEvent.click(tryAgain()));
  expect(global.fetch).not.toHaveBeenCalled();
  // The saved reviews are still browsable while the kind is unknown.
  expect(within(savedList()).getByText("Known good croissant review")).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// A refresh that fails in this workspace, then a successful retry
// ---------------------------------------------------------------------------------------------
it("fails a refresh in place without touching the dataset, then a retry succeeds and clears the failure", async () => {
  jest.useFakeTimers();
  const fetchMock = jest.mocked(global.fetch);
  fetchMock
    .mockResolvedValueOnce(ok(202, summary("processing")))
    .mockResolvedValueOnce(ok(200, summary("failed", { errorCode: "INGESTION_FAILED" })));
  const view = render(await workspace());
  expect(header()).toHaveTextContent("Ingested");

  await act(async () =>
    fireEvent.click(within(refreshCard()).getByRole("button", { name: "Refresh reviews" })),
  );
  expect(fetchMock).toHaveBeenNthCalledWith(
    1,
    REINGEST,
    expect.objectContaining({ method: "POST" }),
  );
  await advancePoll();
  expect(fetchMock).toHaveBeenNthCalledWith(2, STATUS, { method: "POST" });
  expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
  // Before the server data reloads, the open page already shows the target-level failure.
  expect(header()).toHaveTextContent("Refresh failed");
  expect(within(refreshCard()).getByRole("alert")).toHaveTextContent(FAILED_REFRESH_COPY);
  expectKnownGoodDatasetUsable();

  // The server data reloads: the failure is persisted and nothing in the dataset changed.
  server.latest[BAKERY] = { ...bakeryRefreshFailed, error_code: "INGESTION_FAILED" };
  server.kind[BAKERY] = "reingest";
  view.rerender(await workspace());
  expect(header()).toHaveTextContent("Refresh failed");
  expectKnownGoodDatasetUsable();

  // Try again starts a NEW refresh (never the first-collection endpoint) and succeeds.
  fetchMock
    .mockResolvedValueOnce(ok(202, summary("processing", { startedAt: "2026-11-27T11:00:00Z" })))
    .mockResolvedValueOnce(ok(200, summary("succeeded", { savedCount: 1 })));
  await act(async () => fireEvent.click(tryAgain()));
  expect(fetchMock).toHaveBeenNthCalledWith(3, REINGEST, {
    method: "POST",
    signal: expect.any(AbortSignal),
  });
  expect(fetchMock).not.toHaveBeenCalledWith(START, expect.anything());
  await advancePoll();
  expect(mockRouter.refresh).toHaveBeenCalledTimes(2);

  server.reviews[BAKERY] = [...bakeryReviews, review(BAKERY, 4, 4, "Newly collected review")];
  const refreshed = attempt(BAKERY, {
    id: "attempt-refresh-2",
    started_at: "2026-11-27T11:00:00Z",
    finished_at: "2026-11-27T11:01:00Z",
    saved_count: 1,
  });
  server.latest[BAKERY] = refreshed;
  server.lastSuccess[BAKERY] = refreshed;
  delete server.kind[BAKERY];
  view.rerender(await workspace());
  expectNoFailureState();
  expect(header()).toHaveTextContent("Ingested");
  expect(within(savedList()).getByText("Newly collected review")).toBeVisible();
  expectKnownGoodDatasetUsable(3);
});

it.each([
  ["the Ingestion panel's Try again", () => tryAgain()],
  [
    "the refresh card's Retry refresh",
    () => within(refreshCard()).getByRole("button", { name: "Retry refresh" }),
  ],
])(
  "a retry refused by the shared daily limit keeps the dataset and shows the limit (%s)",
  async (_c, button) => {
    persistedRefreshFailure();
    const fetchMock = jest
      .mocked(global.fetch)
      .mockResolvedValue(refused(429, "INGESTION_START_LIMIT"));
    render(await workspace());
    await act(async () => fireEvent.click(button()));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(REINGEST, expect.objectContaining({ method: "POST" }));
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toContain(
      ingestionErrorMessage("INGESTION_START_LIMIT"),
    );
    expect(document.body).not.toHaveTextContent("server copy is not shown");
    expect(mockRouter.refresh).not.toHaveBeenCalled();
    expect(header()).toHaveTextContent("Refresh failed");
    expectKnownGoodDatasetUsable();
  },
);

// ---------------------------------------------------------------------------------------------
// Late failure responses and other analyses
// ---------------------------------------------------------------------------------------------
// Each late answer would act on the page if it were not dropped: a 401 redirects to login, a
// conflict reloads the server data, and the others show a banner (visible on a kept, hidden page).
const LATE_FAILURES: Array<[string, (settle: Deferred) => void, string]> = [
  ["a 401", (d) => d.resolve({ ok: false, status: 401, json: async () => ({}) } as Response), ""],
  [
    "a refresh already in progress",
    (d) => d.resolve(refused(409, "REINGEST_IN_PROGRESS")),
    "Reviews are already being refreshed",
  ],
  [
    "the daily limit",
    (d) => d.resolve(refused(429, "INGESTION_START_LIMIT")),
    ingestionErrorMessage("INGESTION_START_LIMIT"),
  ],
  [
    "a network failure",
    (d) => d.reject(new TypeError("Failed to fetch")),
    "We couldn't reach ReviewLens",
  ],
];
type Deferred = { resolve: (response: Response) => void; reject: (error: Error) => void };
const CHANGES = ["target change", "account change", "leaving the page (Activity hide)"] as const;
const CONTROLS = ["the Ingestion panel", "the refresh card"] as const;

it.each(
  CHANGES.flatMap((change) =>
    CONTROLS.flatMap((control) =>
      LATE_FAILURES.map(
        ([failure, settle, copy]) => [change, control, failure, settle, copy] as const,
      ),
    ),
  ),
)("after a %s, %s ignores %s from the old request", async (change, control, _f, settle, copy) => {
  persistedRefreshFailure();
  const deferred = {} as Deferred;
  jest
    .mocked(global.fetch)
    .mockReturnValue(
      new Promise<Response>((resolve, reject) => Object.assign(deferred, { resolve, reject })),
    );
  const tree = await workspace();
  const view = render(<Activity mode="visible">{tree}</Activity>);
  await act(async () =>
    fireEvent.click(
      control === "the Ingestion panel"
        ? tryAgain()
        : within(refreshCard()).getByRole("button", { name: "Retry refresh" }),
    ),
  );
  expect(global.fetch).toHaveBeenCalledWith(REINGEST, expect.objectContaining({ method: "POST" }));

  if (change === "target change")
    view.rerender(<Activity mode="visible">{await workspace(CAFE)}</Activity>);
  if (change === "account change") {
    server.user = "other-user";
    persistedNothingFailed();
    view.rerender(<Activity mode="visible">{await workspace()}</Activity>);
  }
  if (change === "leaving the page (Activity hide)")
    await act(async () => view.rerender(<Activity mode="hidden">{tree}</Activity>));
  await act(async () => settle(deferred));
  if (change === "leaving the page (Activity hide)")
    await act(async () => view.rerender(<Activity mode="visible">{tree}</Activity>));

  expect(mockRouter.replace).not.toHaveBeenCalled();
  if (copy) expect(document.body).not.toHaveTextContent(copy);
  if (change === "leaving the page (Activity hide)") {
    // Restoring the same workspace reloads its persisted status once (the abandoned request may
    // have started a run server-side) and still shows the persisted failure and the dataset.
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    expect(header()).toHaveTextContent("Refresh failed");
    expectKnownGoodDatasetUsable();
  } else {
    // The new scope shows only its own data.
    expect(mockRouter.refresh).not.toHaveBeenCalled();
    expectNoFailureState();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(header()).toHaveTextContent("Ingested");
  }
});

function persistedNothingFailed() {
  server.latest[BAKERY] = bakerySuccess;
  server.lastSuccess[BAKERY] = bakerySuccess;
  delete server.kind[BAKERY];
}

it("never shows one analysis's failed refresh on another, and restores it from the server on return", async () => {
  persistedRefreshFailure();
  const view = render(await workspace());
  expect(within(refreshCard()).getByRole("alert")).toHaveTextContent(FAILED_REFRESH_COPY);

  view.rerender(await workspace(CAFE));
  expectNoFailureState();
  expect(header()).toHaveTextContent("Ingested");
  expect(within(savedList()).getByText("Cafe flat white review")).toBeVisible();
  expect(within(savedList()).queryByText("Known good croissant review")).not.toBeInTheDocument();

  view.rerender(await workspace());
  expect(header()).toHaveTextContent("Refresh failed");
  expect(within(refreshCard()).getByRole("alert")).toHaveTextContent(FAILED_REFRESH_COPY);
  expectKnownGoodDatasetUsable();
});
