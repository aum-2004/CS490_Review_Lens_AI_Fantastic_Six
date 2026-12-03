import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { listAnalysisTargets } from "@/services/analysis-targets/list-analysis-targets";
import { ProtectedTargetWorkspace } from "@/components/analysis-targets/ProtectedTargetWorkspace";
import { ReviewQuestions } from "@/components/reviews/ReviewQuestions";

// Response HTTP behavior has its own integration suite; keep this suite's fetch fixtures scoped
// to Q&A and ingestion rather than consuming them for the independent response list.
jest.mock("@/lib/api/review-responses", () => ({ loadReviewResponses: async () => [] }));

// Workspace assertions exercise its props/collection state; history has dedicated integration tests.
jest.mock("@/components/reviews/QaHistory", () => ({ QaHistory: () => null }));
import { requirePageUser } from "@/services/auth/access-control";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  getOwnedTargetOrThrow,
  TargetNotFoundError,
} from "@/services/analysis-targets/target-ownership";
import { createSupabaseReviewStore } from "@/services/reviews/supabase-review-store";
import { getReviewSummary } from "@/services/reviews/review-summary";
import { ingestionEnabled, ingestionStorageApproved } from "@/services/ingestion/ingestion-runtime";
import { ingestionRecoveryConfigured } from "@/services/ingestion/ingestion-recovery";
import { ingestionErrorMessage } from "@/services/ingestion/ingestion-state";
import {
  getLatestAttempt,
  type IngestionAttemptRow,
} from "@/services/ingestion/ingestion-attempt-repository";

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
const fetchMock = jest.fn();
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

const listReviews = jest.fn();
const params = Promise.resolve({ targetId: "owned-target" });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(ingestionEnabled).mockReturnValue(true);
  jest.mocked(ingestionStorageApproved).mockReturnValue(true);
  jest.mocked(ingestionRecoveryConfigured).mockReturnValue(true);
  global.fetch = fetchMock;
  jest.spyOn(console, "error").mockImplementation(() => {});
  jest.mocked(requirePageUser).mockResolvedValue({ id: "verified-user", email: null });
  jest.mocked(createSupabaseServerClient).mockResolvedValue({} as never);
  jest.mocked(getOwnedTargetOrThrow).mockResolvedValue({
    id: "owned-target",
    ownerId: "verified-user",
    name: "Bakery",
    platform: "google_maps",
    sourceUrl: "https://www.google.com/maps/place/Bakery",
    googlePlaceId: "ChIJSynthetic",
    createdAt: "2026-11-01T00:00:00Z",
  });
  jest.mocked(createSupabaseReviewStore).mockReturnValue({ listReviews } as never);
  listReviews.mockResolvedValue([]);
  jest.mocked(listAnalysisTargets).mockResolvedValue([
    {
      id: "other-owned-target",
      name: "Cafe",
      platform: "google_maps",
      sourceUrl: "https://www.google.com/maps/place/Cafe",
      createdAt: "2026-11-01T00:00:00Z",
    },
  ]);
  jest.mocked(getLatestAttempt).mockResolvedValue(null);
  jest.mocked(getReviewSummary).mockResolvedValue({
    targetId: "owned-target",
    reviewCount: 0,
    averageRating: null,
    ingestionStatus: null,
    skippedCount: null,
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it("passes the verified session user identity to ReviewQuestions", async () => {
  render(await ProtectedTargetWorkspace({ params }));
  expect(jest.mocked(ReviewQuestions).mock.calls[0][0]).toEqual(
    expect.objectContaining({ userId: "verified-user", targetId: "owned-target" }),
  );
});

it("passes the active target's saved review evidence to the merged citation display", async () => {
  const evidence = {
    id: "11111111-1111-4111-8111-111111111111",
    analysisTargetId: "owned-target",
    rating: 4,
    text: "Saved review used to label supporting evidence.",
    reviewDate: null,
  };
  listReviews.mockResolvedValue([{ ...evidence, reviewerName: "Private reviewer name" }]);

  render(await ProtectedTargetWorkspace({ params }));

  const props = jest.mocked(ReviewQuestions).mock.calls[0][0];
  expect(props.reviews).toEqual([evidence]);
  expect(props.reviews?.[0]).not.toHaveProperty("reviewerName");
});

const persistedAttempt: IngestionAttemptRow = {
  id: "attempt-a",
  analysis_target_id: "owned-target",
  owner_id: "verified-user",
  source_url: "https://www.google.com/maps/place/Bakery",
  submitted_query: "ChIJSynthetic",
  query_kind: "place_id",
  expected_place_id: "ChIJSynthetic",
  provider_request_id: "synthetic-job",
  status: "succeeded",
  started_at: "2026-11-01T12:00:00Z",
  finished_at: "2026-11-01T12:01:00Z",
  saved_count: 1,
  skipped_count: 0,
  error_code: null,
  identity_basis: "expected_place_id",
  verified_identity: null,
};

describe.each([
  ["INGESTION_DISABLED", ingestionEnabled],
  ["STORAGE_NOT_APPROVED", ingestionStorageApproved],
  ["RECOVERY_NOT_CONFIGURED", ingestionRecoveryConfigured],
] as const)("Q&A when collection is blocked by %s", (code, configurationCheck) => {
  it("keeps questions available for previously saved reviews", async () => {
    jest.mocked(configurationCheck).mockReturnValue(false);
    listReviews.mockResolvedValue([
      {
        id: "saved-review",
        analysisTargetId: "owned-target",
        rating: 4,
        text: "Previously saved bakery review",
        reviewerName: null,
        reviewDate: null,
      },
    ]);
    render(await ProtectedTargetWorkspace({ params }));
    expect(screen.getByRole("button", { name: "Ask question" })).toBeEnabled();
    expect(screen.queryByText("Review questions unavailable")).not.toBeInTheDocument();
  });

  it.each([null, "failed", "processing", "succeeded"] as const)(
    "explains the unavailable action for ingestion state %s",
    async (status) => {
      jest.mocked(configurationCheck).mockReturnValue(false);
      jest.mocked(getLatestAttempt).mockResolvedValue(
        status
          ? {
              ...persistedAttempt,
              status,
              saved_count: 0,
              error_code: status === "failed" ? "PROVIDER_QUOTA" : null,
              finished_at: status === "processing" ? null : persistedAttempt.finished_at,
            }
          : null,
      );
      render(await ProtectedTargetWorkspace({ params }));
      const askButton = screen.getByRole("button", { name: "Ask question" });
      const input = screen.getByLabelText(/Question/);
      expect(askButton).toBeDisabled();
      expect(input).toBeDisabled();
      expect(askButton).toHaveAccessibleDescription(
        `No saved reviews are available for this target. ${ingestionErrorMessage(code)}`,
      );
      expect(input).toHaveAccessibleDescription(/Review collection.*unavailable/);
      expect(askButton).not.toHaveAccessibleDescription(
        /Complete ingestion|resolve the failure|Wait for ingestion to complete/,
      );
    },
  );
});

it.each([
  ["succeeded", 0, "Ingested"],
  ["succeeded", 2, "Partially ingested"],
  ["failed", 2, "Failed"],
  ["processing", 0, "Ingesting"],
] as const)(
  "renders persisted %s status with %i skipped records",
  async (status, skipped, label) => {
    jest.mocked(getLatestAttempt).mockResolvedValue({
      ...persistedAttempt,
      status,
      skipped_count: skipped,
      saved_count: status === "succeeded" ? 1 : 0,
      error_code: status === "failed" ? "PROVIDER_QUOTA" : null,
      finished_at: status === "processing" ? null : persistedAttempt.finished_at,
    });
    render(await ProtectedTargetWorkspace({ params }));
    expect(getLatestAttempt).toHaveBeenCalledWith({}, "verified-user", "owned-target");
    expect(getReviewSummary).toHaveBeenCalledWith(
      { listReviews },
      {},
      "verified-user",
      "owned-target",
    );
    expect(screen.getAllByText(label, { exact: true })).toHaveLength(2);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Bakery");
    // Empty review rows do not override the persisted operation result.
    expect(screen.getByText(/No saved reviews yet/)).toBeInTheDocument();
    const askButton = screen.getByRole("button", { name: "Ask question" });
    expect(askButton).toBeDisabled();
    expect(askButton).toHaveAccessibleDescription(
      status === "failed"
        ? /most recent ingestion failed.*no saved reviews/
        : status === "processing"
          ? /Ingestion is in progress.*Wait for ingestion/
          : /Ingestion completed.*no saved reviews.*Reload.*contact the project team/,
    );
  },
);

it.each(["failed", null] as const)(
  "does not mistake existing review rows for success when the persisted attempt is %s",
  async (status) => {
    jest
      .mocked(getLatestAttempt)
      .mockResolvedValue(
        status
          ? { ...persistedAttempt, status, saved_count: 0, error_code: "PROVIDER_QUOTA" }
          : null,
      );
    listReviews.mockResolvedValue([
      {
        id: "review-a",
        analysisTargetId: "owned-target",
        rating: 4,
        text: "Previously saved bakery review",
        reviewerName: null,
        reviewDate: null,
      },
    ]);
    render(await ProtectedTargetWorkspace({ params }));
    expect(screen.getAllByText("Previously saved bakery review")).toHaveLength(2);
    expect(screen.getAllByText(status ? "Failed" : "Not ingested")).toHaveLength(2);
    expect(screen.queryByText("Ingested", { exact: true })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask question" })).toBeEnabled();
    expect(screen.queryByText("Review questions unavailable")).not.toBeInTheDocument();
  },
);

it("opens an owned target with the shared shell, context, empty reviews and ingestion path", async () => {
  render(await ProtectedTargetWorkspace({ params }));
  expect(requirePageUser).toHaveBeenCalledWith("/analysis-targets/owned-target");
  expect(getOwnedTargetOrThrow).toHaveBeenCalledWith({}, "owned-target", "verified-user");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Bakery");
  expect(screen.getByText("Google Maps", { exact: true })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Start ingestion" })).toBeEnabled();
  expect(screen.getByText(/No saved reviews yet/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Ask question" })).toHaveAccessibleDescription(
    /No saved reviews.*Complete ingestion in the Ingestion panel/,
  );
  expect(screen.getAllByText("Not ingested")).toHaveLength(2);
  expect(screen.queryByText("Ingested", { exact: true })).not.toBeInTheDocument();
});

it("renders the persisted review count and average rating for the active target", async () => {
  jest.mocked(getReviewSummary).mockResolvedValue({
    targetId: "owned-target",
    reviewCount: 3,
    averageRating: 4.333,
    ingestionStatus: "succeeded",
    skippedCount: 0,
  });

  render(await ProtectedTargetWorkspace({ params }));

  expect(screen.getByText("Reviews saved")).toBeInTheDocument();
  expect(screen.getByText("3")).toBeInTheDocument();
  expect(screen.getByText("4.3 / 5")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Review summary" })).toHaveTextContent(
    "Active target: Bakery · Google Maps",
  );
  expect(getReviewSummary).toHaveBeenCalledWith(
    { listReviews },
    {},
    "verified-user",
    "owned-target",
  );
  expect(listReviews).toHaveBeenCalled();
});

it("refreshes the server workspace with updated persisted summary after ingestion completes", async () => {
  jest.useFakeTimers();
  const processingAttempt = {
    ...persistedAttempt,
    status: "processing" as const,
    finished_at: null,
  };
  const completedAttempt = {
    ...persistedAttempt,
    saved_count: 2,
    finished_at: "2026-11-01T12:02:00Z",
  };
  jest.mocked(getLatestAttempt).mockResolvedValue(processingAttempt);
  jest.mocked(getReviewSummary).mockResolvedValue({
    targetId: "owned-target",
    reviewCount: 1,
    averageRating: 4,
    ingestionStatus: "processing",
    skippedCount: 0,
  });
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      success: true,
      data: {
        state: "succeeded",
        startedAt: processingAttempt.started_at,
        finishedAt: completedAttempt.finished_at,
        savedCount: 2,
        skippedCount: 0,
        errorCode: null,
        identityBasis: null,
        providerBusinessName: null,
      },
    }),
  });

  const { rerender } = render(await ProtectedTargetWorkspace({ params }));
  expect(screen.getByText("4.0 / 5")).toBeInTheDocument();

  await act(async () => {
    jest.advanceTimersByTime(5000);
    await Promise.resolve();
  });
  expect(mockRouter.refresh).toHaveBeenCalledTimes(1);

  jest.mocked(getLatestAttempt).mockResolvedValue(completedAttempt);
  jest.mocked(getReviewSummary).mockResolvedValue({
    targetId: "owned-target",
    reviewCount: 2,
    averageRating: 4.5,
    ingestionStatus: "succeeded",
    skippedCount: 0,
  });
  rerender(await ProtectedTargetWorkspace({ params }));

  expect(screen.getByText("2")).toBeInTheDocument();
  expect(screen.getByText("4.5 / 5")).toBeInTheDocument();
  expect(screen.queryByText("4.0 / 5")).not.toBeInTheDocument();
});

it("renders an empty persisted summary without treating it as unavailable", async () => {
  jest.mocked(getReviewSummary).mockResolvedValue({
    targetId: "owned-target",
    reviewCount: 0,
    averageRating: null,
    ingestionStatus: null,
    skippedCount: null,
  });

  render(await ProtectedTargetWorkspace({ params }));

  expect(screen.getByText("No ratings yet")).toBeInTheDocument();
  expect(screen.getByText("Unavailable")).toBeInTheDocument();
  expect(
    screen.queryByText("We couldn't load the review summary. Please try again."),
  ).not.toBeInTheDocument();
});

it("handles summary failure independently and offers a safe retry", async () => {
  jest.mocked(getReviewSummary).mockRejectedValue(new Error("private database credentials"));

  render(await ProtectedTargetWorkspace({ params }));

  expect(screen.getByRole("alert")).toHaveTextContent(
    "We couldn't load the review summary. Please try again.",
  );
  expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  expect(screen.getByText(/No saved reviews yet/)).toBeInTheDocument();
  expect(document.body.textContent).not.toContain("private database credentials");
  expect(document.body.textContent).not.toContain("Reviews saved");
});

it("loads the selected target summary instead of retaining the previous target", async () => {
  const targetB = {
    id: "target-b",
    ownerId: "verified-user",
    name: "Cafe",
    platform: "google_maps" as const,
    sourceUrl: "https://www.google.com/maps/place/Cafe",
    googlePlaceId: "ChISyntheticB",
    createdAt: "2026-11-02T00:00:00Z",
  };
  jest.mocked(getOwnedTargetOrThrow).mockImplementation(async (_client, targetId) =>
    targetId === "target-b"
      ? targetB
      : {
          id: "owned-target",
          ownerId: "verified-user",
          name: "Bakery",
          platform: "google_maps" as const,
          sourceUrl: "https://www.google.com/maps/place/Bakery",
          googlePlaceId: "ChIJSynthetic",
          createdAt: "2026-11-01T00:00:00Z",
        },
  );
  jest.mocked(getReviewSummary).mockImplementation(async (_store, _client, _userId, targetId) => ({
    targetId,
    reviewCount: targetId === "target-b" ? 8 : 3,
    averageRating: targetId === "target-b" ? 2.5 : 4.3,
    ingestionStatus: null,
    skippedCount: null,
  }));

  const first = await ProtectedTargetWorkspace({ params });
  render(first);
  expect(screen.getByText("4.3 / 5")).toBeInTheDocument();

  cleanup();
  render(await ProtectedTargetWorkspace({ params: Promise.resolve({ targetId: "target-b" }) }));
  expect(screen.getByText("2.5 / 5")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Review summary" })).toHaveTextContent(
    "Active target: Cafe · Google Maps",
  );
  expect(screen.getByRole("region", { name: "Review summary" })).not.toHaveTextContent("Bakery");
  expect(screen.queryByText("4.3 / 5")).not.toBeInTheDocument();
  expect(getReviewSummary).toHaveBeenLastCalledWith(
    { listReviews },
    {},
    "verified-user",
    "target-b",
  );
});

it("never labels unavailable status as no ingestion", async () => {
  jest.mocked(getLatestAttempt).mockRejectedValue(new Error("status database unavailable"));
  render(await ProtectedTargetWorkspace({ params }));
  expect(screen.queryByText("Not ingested")).not.toBeInTheDocument();
  expect(screen.getAllByText("Status unavailable")).toHaveLength(3);
});
it("shows the creation confirmation only after verifying the owned target", async () => {
  render(
    await ProtectedTargetWorkspace({ params, searchParams: Promise.resolve({ created: "1" }) }),
  );
  expect(screen.getByText("Target created. You can now start ingestion.")).toHaveAttribute(
    "class",
    "max-w-prose",
  );
  expect(getOwnedTargetOrThrow).toHaveBeenCalled();
});
it("does not let a creation marker disclose an unavailable target", async () => {
  jest.mocked(getOwnedTargetOrThrow).mockRejectedValue(new TargetNotFoundError());
  render(
    await ProtectedTargetWorkspace({ params, searchParams: Promise.resolve({ created: "1" }) }),
  );
  expect(
    screen.queryByText("Target created. You can now start ingestion."),
  ).not.toBeInTheDocument();
  expect(listReviews).not.toHaveBeenCalled();
  expect(getLatestAttempt).not.toHaveBeenCalled();
  expect(listAnalysisTargets).not.toHaveBeenCalled();
  expect(getReviewSummary).not.toHaveBeenCalled();
});

it("does not query protected data when authentication redirects", async () => {
  jest.mocked(requirePageUser).mockRejectedValue(new Error("NEXT_REDIRECT"));
  await expect(ProtectedTargetWorkspace({ params })).rejects.toThrow("NEXT_REDIRECT");
  expect(createSupabaseServerClient).not.toHaveBeenCalled();
  expect(listReviews).not.toHaveBeenCalled();
  expect(listAnalysisTargets).not.toHaveBeenCalled();
  expect(getReviewSummary).not.toHaveBeenCalled();
});

it("offers owned targets after verification and keeps context if the switch list fails", async () => {
  const { unmount } = render(await ProtectedTargetWorkspace({ params }));
  expect(listAnalysisTargets).toHaveBeenCalledWith({}, "verified-user");
  expect(jest.mocked(requirePageUser).mock.invocationCallOrder[0]).toBeLessThan(
    jest.mocked(getOwnedTargetOrThrow).mock.invocationCallOrder[0],
  );
  expect(jest.mocked(getOwnedTargetOrThrow).mock.invocationCallOrder[0]).toBeLessThan(
    jest.mocked(listAnalysisTargets).mock.invocationCallOrder[0],
  );
  fireEvent.click(screen.getByRole("button", { name: /^Switch target:/ }));
  const nav = within(screen.getByRole("navigation", { name: "Switch analysis target" }));
  expect(nav.getByRole("link", { name: /^Bakery \(active\)/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(nav.getByRole("link", { name: "Cafe" })).toHaveAttribute(
    "href",
    "/analysis-targets/other-owned-target",
  );
  expect(screen.getByRole("region", { name: "Target ingestion" })).toHaveTextContent(
    "Active target: Bakery · Google Maps",
  );
  unmount();
  jest.mocked(listAnalysisTargets).mockRejectedValueOnce(new Error("PRIVATE_DATABASE_DETAIL"));
  render(await ProtectedTargetWorkspace({ params }));
  fireEvent.click(screen.getByRole("button", { name: /^Switch target:/ }));
  expect(screen.getByText(/We couldn't load your other targets/)).toBeVisible();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Bakery");
  expect(screen.getByRole("link", { name: "View all targets" })).toHaveAttribute(
    "href",
    "/analysis-targets",
  );
  expect(document.body).not.toHaveTextContent("PRIVATE_DATABASE_DETAIL");
});

it("denies unavailable targets before accessing reviews or rendering ingestion", async () => {
  jest.mocked(getOwnedTargetOrThrow).mockRejectedValue(new TargetNotFoundError());
  render(await ProtectedTargetWorkspace({ params }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "This target isn't available to your account",
  );
  expect(listReviews).not.toHaveBeenCalled();
  expect(listAnalysisTargets).not.toHaveBeenCalled();
  expect(screen.queryByRole("region", { name: "Review browser" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Review filters")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Start ingestion" })).not.toBeInTheDocument();
  expect(document.body.textContent).not.toContain("Bakery");
});

it("keeps target context when reviews fail and does not misrepresent failure as an empty dataset", async () => {
  listReviews.mockRejectedValue(new Error("private SQL"));
  render(await ProtectedTargetWorkspace({ params }));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Bakery");
  expect(screen.getByRole("alert")).toHaveTextContent("We couldn't load the saved reviews");
  expect(screen.queryByText(/No saved reviews yet/)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Ask question" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Ask question" })).toHaveAccessibleDescription(
    /couldn't load the saved reviews.*Retry loading/,
  );
  expect(screen.getByRole("link", { name: "Export reviews as CSV" })).toHaveAttribute(
    "href",
    "/api/analysis-targets/owned-target/reviews/export",
  );
  expect(document.body.textContent).not.toContain("private SQL");
});

it("handles a target lookup failure safely with retry", async () => {
  jest.mocked(getOwnedTargetOrThrow).mockRejectedValue(new Error("private DB credentials"));
  render(await ProtectedTargetWorkspace({ params }));
  expect(screen.getByRole("alert")).toHaveTextContent("We couldn't load this target");
  expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  expect(listReviews).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain("private DB");
});
