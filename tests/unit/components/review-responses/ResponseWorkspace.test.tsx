import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ResponseWorkspace } from "@/components/review-responses/ResponseWorkspace";
import {
  loadReviewResponses,
  createReviewResponse,
  updateReviewResponse,
  deleteReviewResponse,
  ReviewResponseError,
} from "@/lib/api/review-responses";
import type { ReviewDisplay } from "@/components/reviews/ReviewList";
import type { ReviewResponse } from "@/types/review-response";

jest.mock("@/lib/api/review-responses", () => ({
  ...jest.requireActual("@/lib/api/review-responses"),
  loadReviewResponses: jest.fn(),
  createReviewResponse: jest.fn(),
  updateReviewResponse: jest.fn(),
  deleteReviewResponse: jest.fn(),
}));
const replace = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
const reviews: ReviewDisplay[] = [
  {
    id: "review-a",
    text: "Excellent bread",
    rating: 5,
    reviewerName: "Guest",
    reviewDate: "2026-11-01",
  },
  { id: "review-b", text: "Long queue", rating: 2, reviewerName: null, reviewDate: null },
];
const saved: ReviewResponse = {
  id: "response-a",
  analysisTargetId: "target-a",
  reviewId: "review-a",
  responseText: "Thanks for visiting",
  status: "draft",
  createdAt: "2026-12-02T00:00:00Z",
  updatedAt: "2026-12-02T00:00:00Z",
};
const load = jest.mocked(loadReviewResponses);
const create = jest.mocked(createReviewResponse);
const update = jest.mocked(updateReviewResponse);
const remove = jest.mocked(deleteReviewResponse);
const manager = () => screen.getByLabelText("Response Manager");
const browser = () => screen.getByRole("region", { name: "Review browser" });
const editor = () => screen.getByLabelText("Response editor");
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
beforeEach(() => {
  jest.resetAllMocks();
  load.mockResolvedValue([]);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
});
const workspace = (
  props: Partial<{ userId: string; targetId: string; reviews: ReviewDisplay[] }> = {},
) => <ResponseWorkspace userId="user-a" targetId="target-a" reviews={reviews} {...props} />;

const statistic = (label: string) =>
  within(screen.getByRole("region", { name: "Response statistics" })).getByText(label, {
    exact: true,
  }).nextElementSibling;

it("keeps complete-dataset counts independent of both response and browser filters", async () => {
  const allReviews = [
    ...reviews,
    { ...reviews[0], id: "review-c", text: "Third review" },
    { ...reviews[0], id: "review-d", text: "Fourth review" },
  ];
  load.mockResolvedValueOnce([
    saved,
    { ...saved, id: "response-b", reviewId: "review-b", status: "ready_to_post" },
    { ...saved, id: "response-c", reviewId: "review-c", status: "manually_posted" },
  ]);
  render(workspace({ reviews: allReviews }));
  await screen.findByRole("region", { name: "Response statistics" });
  expect(statistic("Total reviews")).toHaveTextContent("4");
  for (const label of ["No response", "Draft", "Ready to Post", "Manually Posted"])
    expect(statistic(label)).toHaveTextContent("1");
  fireEvent.change(screen.getByLabelText("Minimum rating"), { target: { value: "4" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  expect(within(browser()).getByText("3 matching reviews")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Filter by response status"), {
    target: { value: "ready_to_post" },
  });
  expect(
    within(manager()).getByRole("list", { name: "Reviews and saved responses" }),
  ).toHaveTextContent("Long queue");
  expect(within(browser()).getByRole("list", { name: "Saved reviews" })).not.toHaveTextContent(
    "Long queue",
  );
  expect(statistic("Total reviews")).toHaveTextContent("4");
  fireEvent.change(screen.getByLabelText("Filter by response status"), {
    target: { value: "none" },
  });
  expect(within(manager()).getByRole("list")).toHaveTextContent("Fourth review");
  expect(screen.queryByLabelText("Response status")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Filter by response status"), {
    target: { value: "all" },
  });
  expect(within(manager()).getByRole("list").children).toHaveLength(4);
});

it("shows persisted status until confirmation, serializes changes, and reconciles counts and filtered rows", async () => {
  load.mockResolvedValueOnce([saved]);
  render(workspace());
  await screen.findByLabelText("Response status");
  fireEvent.change(screen.getByLabelText("Filter by response status"), {
    target: { value: "draft" },
  });
  const pending = deferred<ReviewResponse>();
  update.mockReturnValueOnce(pending.promise);
  fireEvent.change(screen.getByLabelText("Response status"), {
    target: { value: "ready_to_post" },
  });
  expect(screen.getByLabelText("Response status")).toHaveValue("draft");
  expect(screen.getByLabelText("Response status")).toBeDisabled();
  expect(screen.getByLabelText("Filter by response status")).toBeDisabled();
  expect(statistic("Draft")).toHaveTextContent("1");
  fireEvent.change(screen.getByLabelText("Response status"), {
    target: { value: "manually_posted" },
  });
  expect(update).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve({ ...saved, status: "ready_to_post" }));
  expect(statistic("Draft")).toHaveTextContent("0");
  expect(statistic("Ready to Post")).toHaveTextContent("1");
  expect(within(manager()).getByText("No reviews match this response filter.")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Filter by response status"), {
    target: { value: "all" },
  });
  update.mockResolvedValueOnce({ ...saved, status: "manually_posted" });
  fireEvent.change(screen.getByLabelText("Response status"), {
    target: { value: "manually_posted" },
  });
  await waitFor(() => expect(statistic("Manually Posted")).toHaveTextContent("1"));
  fireEvent.click(within(manager()).getByRole("button", { name: "Open saved response" }));
  fireEvent.change(screen.getByLabelText("Your response *"), { target: { value: "New wording" } });
  update.mockResolvedValueOnce({ ...saved, responseText: "New wording", status: "draft" });
  fireEvent.click(screen.getByRole("button", { name: "Save response" }));
  await waitFor(() => expect(statistic("Draft")).toHaveTextContent("1"));
  expect(statistic("Manually Posted")).toHaveTextContent("0");
  expect(screen.getByLabelText("Response status")).toHaveValue("draft");
});

it("retains persisted status on rejection and hides statistics when authoritative recovery fails", async () => {
  load.mockResolvedValueOnce([saved]);
  render(workspace());
  await screen.findByLabelText("Response status");
  update.mockRejectedValueOnce(new Error("offline"));
  load.mockResolvedValueOnce([saved]);
  fireEvent.change(screen.getByLabelText("Response status"), {
    target: { value: "ready_to_post" },
  });
  await waitFor(() => expect(screen.getByLabelText("Response status")).toBeEnabled());
  expect(screen.getByLabelText("Response status")).toHaveValue("draft");
  expect(statistic("Draft")).toHaveTextContent("1");
  expect(within(manager()).getByRole("alert")).toHaveTextContent("couldn't confirm");
  update.mockRejectedValueOnce(new Error("offline"));
  load.mockRejectedValueOnce(new Error("offline"));
  fireEvent.change(screen.getByLabelText("Response status"), {
    target: { value: "ready_to_post" },
  });
  await screen.findByRole("button", { name: "Retry loading responses" });
  expect(screen.queryByRole("region", { name: "Response statistics" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Response status")).not.toBeInTheDocument();
});

it("preserves response filters and drafts through same-target refresh and resets filters across account/target scopes", async () => {
  load.mockResolvedValue([saved]);
  const view = render(workspace());
  await screen.findByLabelText("Filter by response status");
  fireEvent.change(screen.getByLabelText("Filter by response status"), {
    target: { value: "draft" },
  });
  fireEvent.click(within(browser()).getByRole("button", { name: "Open saved response" }));
  fireEvent.change(screen.getByLabelText("Your response *"), {
    target: { value: "Unsaved draft" },
  });
  view.rerender(workspace({ reviews: [...reviews, { ...reviews[0], id: "review-c" }] }));
  await waitFor(() =>
    expect(screen.getByLabelText("Filter by response status")).toHaveValue("draft"),
  );
  expect(statistic("Total reviews")).toHaveTextContent("3");
  expect(statistic("No response")).toHaveTextContent("2");
  expect(screen.getByLabelText("Your response *")).toHaveValue("Unsaved draft");
  load.mockResolvedValue([]);
  view.rerender(workspace({ userId: "user-b" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Filter by response status")).toHaveValue("all"),
  );
  fireEvent.change(screen.getByLabelText("Filter by response status"), {
    target: { value: "none" },
  });
  view.rerender(workspace({ userId: "user-b", targetId: "target-b" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Filter by response status")).toHaveValue("all"),
  );
  expect(screen.queryByLabelText("Response editor")).not.toBeInTheDocument();
});

it("uses all 1,007 reviews for statistics while paginating a response filter and resets the page on filter changes", async () => {
  const largeReviews = Array.from({ length: 1007 }, (_, n) => ({
    ...reviews[0],
    id: `large-${n}`,
    text: `Large review ${n}`,
  }));
  render(workspace({ reviews: largeReviews }));
  // The separate Review Browser renders the complete fixture. Keep manager queries within its
  // panel so accessibility/label lookup does not repeatedly scan 1,007 unrelated browser rows.
  const responseManager = within(screen.getByRole("region", { name: "Response Manager" }));
  const filter = await responseManager.findByLabelText("Filter by response status");
  const statistics = within(responseManager.getByRole("region", { name: "Response statistics" }));
  const count = (label: string) => statistics.getByText(label, { exact: true }).nextElementSibling;
  expect(count("Total reviews")).toHaveTextContent("1007");
  expect(count("No response")).toHaveTextContent("1007");
  expect(responseManager.getAllByRole("listitem")).toHaveLength(25);
  fireEvent.click(responseManager.getByRole("button", { name: "Next responses" }));
  expect(responseManager.getByText("Page 2 of 41")).toBeVisible();
  fireEvent.change(filter, {
    target: { value: "none" },
  });
  expect(responseManager.getByText("Page 1 of 41")).toBeVisible();
  fireEvent.change(filter, {
    target: { value: "draft" },
  });
  expect(responseManager.getByText("No reviews match this response filter.")).toBeVisible();
  expect(responseManager.queryByRole("list")).not.toBeInTheDocument();
  expect(count("Total reviews")).toHaveTextContent("1007");
}, 20_000);

it("keeps the current response page after a confirmed status change removes a filtered row", async () => {
  const pageReviews = Array.from({ length: 60 }, (_, index) => ({
    ...reviews[0],
    id: `page-review-${index}`,
    text: `Page review ${index}`,
  }));
  const responses = pageReviews.map((review, index) => ({
    ...saved,
    id: `page-response-${index}`,
    reviewId: review.id,
  }));
  load.mockResolvedValueOnce(responses);
  render(workspace({ reviews: pageReviews }));
  const responseManager = within(screen.getByRole("region", { name: "Response Manager" }));
  const filter = await responseManager.findByLabelText("Filter by response status");
  fireEvent.change(filter, { target: { value: "draft" } });
  fireEvent.click(responseManager.getByRole("button", { name: "Next responses" }));
  update.mockResolvedValueOnce({ ...responses[25], status: "ready_to_post" });
  fireEvent.change(responseManager.getAllByLabelText("Response status")[0], {
    target: { value: "ready_to_post" },
  });
  await waitFor(() => expect(statistic("Draft")).toHaveTextContent("59"));
  expect(responseManager.getByText("Page 2 of 3")).toBeVisible();
  expect(responseManager.getByText("Page review 26")).toBeVisible();
  expect(filter).toHaveValue("draft");
});

it("opens from both surfaces, shares saved state, and deletes only after confirmation", async () => {
  render(workspace());
  await waitFor(() =>
    expect(within(browser()).getAllByRole("button", { name: "Write a response" })[0]).toBeEnabled(),
  );
  fireEvent.click(within(browser()).getAllByRole("button", { name: "Write a response" })[0]);
  fireEvent.change(screen.getByLabelText("Your response *"), {
    target: { value: saved.responseText },
  });
  create.mockResolvedValueOnce(saved);
  fireEvent.click(within(editor()).getByRole("button", { name: "Save response" }));
  await waitFor(() => expect(within(manager()).getByText(saved.responseText)).toBeVisible());
  expect(within(browser()).getByRole("button", { name: "Open saved response" })).toBeDisabled();
  fireEvent.click(within(editor()).getByRole("button", { name: "Cancel" }));
  fireEvent.click(within(manager()).getByRole("button", { name: "Open saved response" }));
  expect(screen.getByLabelText("Your response *")).toHaveValue(saved.responseText);
  update.mockResolvedValueOnce({ ...saved, responseText: "Edited text" });
  fireEvent.change(screen.getByLabelText("Your response *"), { target: { value: "Edited text" } });
  fireEvent.click(within(editor()).getByRole("button", { name: "Save response" }));
  await waitFor(() => expect(within(manager()).getByText("Edited text")).toBeVisible());
  fireEvent.click(within(editor()).getByRole("button", { name: "Delete response" }));
  const dialog = screen.getByRole("dialog", { name: "Delete saved response?" });
  const deleting = deferred<void>();
  remove.mockReturnValueOnce(deleting.promise);
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete response" }));
  expect(within(manager()).getByText("Edited text")).toBeVisible();
  await act(async () => deleting.resolve());
  await waitFor(() => expect(screen.queryByLabelText("Response editor")).not.toBeInTheDocument());
  expect(within(manager()).queryByText("Edited text")).not.toBeInTheDocument();
  expect(within(manager()).getAllByText("No saved response")).toHaveLength(2);
  expect(within(browser()).getByRole("list", { name: "Saved reviews" })).toHaveTextContent(
    "Excellent bread",
  );
});

it("reopens persisted responses after a fresh workspace mount", async () => {
  load.mockResolvedValue([saved]);
  const first = render(workspace());
  await screen.findByText(saved.responseText);
  first.unmount();
  render(workspace());
  await waitFor(() =>
    expect(within(manager()).getByRole("button", { name: "Open saved response" })).toBeEnabled(),
  );
  fireEvent.click(within(manager()).getByRole("button", { name: "Open saved response" }));
  expect(screen.getByLabelText("Your response *")).toHaveValue(saved.responseText);
});

it("preserves the draft and existing browser filters through same-target refresh and duplicate recovery", async () => {
  const view = render(workspace());
  await waitFor(() =>
    expect(within(manager()).getAllByRole("button", { name: "Write a response" })[0]).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("Minimum rating"), { target: { value: "4" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  expect(within(browser()).getByText("1 matching review")).toBeVisible();
  expect(within(manager()).getByText("Long queue")).toBeVisible();
  fireEvent.click(within(browser()).getByRole("button", { name: "Write a response" }));
  fireEvent.change(screen.getByLabelText("Your response *"), { target: { value: "My draft" } });
  create.mockRejectedValueOnce(new ReviewResponseError("RESPONSE_EXISTS", 409, "Conflict"));
  load.mockResolvedValueOnce([saved]);
  fireEvent.click(within(editor()).getByRole("button", { name: "Save response" }));
  await waitFor(() => expect(within(manager()).getByText(saved.responseText)).toBeVisible());
  expect(screen.getByLabelText("Your response *")).toHaveValue("My draft");
  load.mockResolvedValueOnce([saved]);
  view.rerender(
    workspace({
      reviews: [...reviews, { ...reviews[0], id: "review-c", rating: 1, text: "New review" }],
    }),
  );
  await waitFor(() => expect(screen.getByRole("button", { name: "Save response" })).toBeEnabled());
  expect(screen.getByLabelText("Your response *")).toHaveValue("My draft");
  expect(within(browser()).getByText("1 matching review")).toBeVisible();
  expect(within(manager()).getByText("New review")).toBeVisible();
});

it("keeps reviews usable on API failure, never labels unknown rows as unanswered, and retries", async () => {
  load.mockRejectedValueOnce(new Error("offline"));
  render(workspace());
  await screen.findByRole("button", { name: "Retry loading responses" });
  expect(within(browser()).getByRole("list", { name: "Saved reviews" })).toHaveTextContent(
    "Excellent bread",
  );
  expect(within(manager()).queryByText("No saved response")).not.toBeInTheDocument();
  expect(
    within(browser()).getAllByRole("button", { name: "Responses unavailable" })[0],
  ).toBeDisabled();
  load.mockResolvedValueOnce([saved]);
  fireEvent.click(screen.getByRole("button", { name: "Retry loading responses" }));
  await waitFor(() => expect(within(manager()).getByText(saved.responseText)).toBeVisible());
});

it("preserves unsaved text when a mutation and its authoritative recovery fail", async () => {
  render(workspace());
  await waitFor(() =>
    expect(within(manager()).getAllByRole("button", { name: "Write a response" })[0]).toBeEnabled(),
  );
  fireEvent.click(within(manager()).getAllByRole("button", { name: "Write a response" })[0]);
  fireEvent.change(screen.getByLabelText("Your response *"), { target: { value: "Keep my work" } });
  create.mockRejectedValueOnce(new Error("offline"));
  load.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Save response" }));
  await screen.findByRole("button", { name: "Retry loading responses" });
  expect(screen.getByLabelText("Your response *")).toHaveValue("Keep my work");
  await waitFor(() => expect(screen.getByRole("button", { name: "Save response" })).toBeDisabled());
});

it.each(["account", "target"])(
  "does not display or accept pending old data after a %s switch",
  async (kind) => {
    load.mockResolvedValueOnce([saved]);
    const view = render(workspace());
    await waitFor(() =>
      expect(within(manager()).getByRole("button", { name: "Open saved response" })).toBeEnabled(),
    );
    fireEvent.click(within(manager()).getByRole("button", { name: "Open saved response" }));
    fireEvent.change(screen.getByLabelText("Your response *"), {
      target: { value: "Old account draft" },
    });
    const writing = deferred<ReviewResponse>();
    update.mockReturnValueOnce(writing.promise);
    fireEvent.click(screen.getByRole("button", { name: "Save response" }));
    view.rerender(
      workspace(
        kind === "account"
          ? { userId: "user-b" }
          : {
              targetId: "target-b",
              reviews: [{ ...reviews[0], id: "review-z", text: "Target B review" }],
            },
      ),
    );
    expect(screen.queryByLabelText("Response editor")).not.toBeInTheDocument();
    expect(screen.queryByText(saved.responseText)).not.toBeInTheDocument();
    await act(async () => writing.resolve({ ...saved, responseText: "Old account draft" }));
    expect(screen.queryByText("Old account draft")).not.toBeInTheDocument();
    expect(screen.queryByText("Response saved.")).not.toBeInTheDocument();
  },
);

it("redirects to sign-in without retaining saved responses after session expiry", async () => {
  load.mockRejectedValueOnce(new ReviewResponseError("AUTHENTICATION_REQUIRED", 401, "Expired"));
  render(workspace());
  await waitFor(() =>
    expect(replace).toHaveBeenCalledWith("/login?next=%2Fanalysis-targets%2Ftarget-a"),
  );
  expect(within(manager()).queryByText("No saved response")).not.toBeInTheDocument();
});

it("represents no reviews normally after a successful empty response load", async () => {
  render(workspace({ reviews: [] }));
  await waitFor(() =>
    expect(within(manager()).getByText("There are no saved reviews to respond to.")).toBeVisible(),
  );
  expect(
    within(manager()).queryByRole("button", { name: "Write a response" }),
  ).not.toBeInTheDocument();
});
