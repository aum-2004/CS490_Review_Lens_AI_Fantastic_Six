import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { WorkspaceReviewQuestions } from "@/components/reviews/WorkspaceReviewQuestions";
import { ClearQaHistoryError, clearQaHistory } from "@/lib/api/clear-qa-history";
import { loadQaHistory, type SavedQaExchange } from "@/lib/api/qa-history";
import { askReviewQuestion } from "@/lib/api/review-questions";

// S3-008: the Clear button in S3-007's history slot, rendered inside the real Q&A panel.
const mockReplace = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace, bfcacheId: "page" }),
}));
jest.mock("@/lib/api/qa-history", () => ({ loadQaHistory: jest.fn() }));
jest.mock("@/lib/api/review-questions", () => ({
  ...jest.requireActual("@/lib/api/review-questions"),
  askReviewQuestion: jest.fn(),
}));
jest.mock("@/lib/api/clear-qa-history", () => ({
  ...jest.requireActual("@/lib/api/clear-qa-history"),
  clearQaHistory: jest.fn(),
}));
const load = jest.mocked(loadQaHistory);
const ask = jest.mocked(askReviewQuestion);
const clear = jest.mocked(clearQaHistory);

const props = {
  userId: "user-a",
  targetId: "target-a",
  targetName: "Bakery",
  reviewsAvailable: true,
};
const row = (question: string, index: number): SavedQaExchange => ({
  id: `eeeeeeee-eeee-4eee-8eee-${String(index).padStart(12, "0")}`,
  question,
  answer: `Response for ${question}`,
  outcome: "insufficient_evidence",
  citedReviewIds: [],
  createdAt: "2026-11-28T10:00:00Z",
});
const history = () => screen.getByRole("region", { name: "Saved Q&A history" });
const clearButton = () => within(history()).getByRole("button", { name: "Clear Q&A history" });
// The one confirmation dialog. Queried directly: once closed it has no accessible name in jsdom.
const dialog = () => {
  const element = document.querySelector("dialog");
  if (!element) throw new Error("dialog not rendered");
  return element;
};
const confirmButton = () =>
  within(dialog()).getByRole("button", { name: /^(Clear history|Clearing…)$/, hidden: true });

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
beforeEach(() => {
  jest.clearAllMocks();
  load.mockReset();
  load.mockResolvedValue([row("Bakery bread?", 1), row("Parking?", 2)]);
  clear.mockReset();
  clear.mockResolvedValue(2);
});

async function renderPanel() {
  render(<WorkspaceReviewQuestions {...props} />);
  await screen.findByText("Bakery bread?");
}

it("asks for confirmation that explains what is kept; Cancel and Escape clear nothing", async () => {
  await renderPanel();

  fireEvent.click(clearButton());
  expect(screen.getByRole("dialog", { name: "Clear Q&A history?" })).toBe(dialog());
  expect(dialog()).toHaveAttribute("open");
  expect(dialog()).toHaveTextContent(
    "Remove every saved question and answer for this analysis? This cannot be undone.",
  );
  expect(dialog()).toHaveTextContent(
    "The analysis, its source, saved reviews and ingestion summary are kept.",
  );
  expect(dialog()).toHaveTextContent("still count toward your daily limit");
  expect(within(dialog()).getByRole("button", { name: "Cancel", hidden: true })).toHaveFocus();

  fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel", hidden: true }));
  expect(dialog()).not.toHaveAttribute("open");
  expect(clearButton()).toHaveFocus();

  fireEvent.click(clearButton());
  fireEvent(dialog(), new Event("cancel", { cancelable: true }));
  expect(dialog()).not.toHaveAttribute("open");

  expect(clear).not.toHaveBeenCalled();
  expect(screen.getByText("Bakery bread?")).toBeInTheDocument();
});

it("clears through the panel's guard, empties the history and announces it", async () => {
  await renderPanel();
  load.mockResolvedValue([]);

  fireEvent.click(clearButton());
  await act(async () => fireEvent.click(confirmButton()));

  expect(clear).toHaveBeenCalledTimes(1);
  expect(clear.mock.calls[0][0]).toBe("target-a");
  expect(clear.mock.calls[0][1]).toBeInstanceOf(AbortSignal);
  await waitFor(() => expect(screen.queryByText("Bakery bread?")).not.toBeInTheDocument());
  expect(screen.queryByText("Parking?")).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByText("Q&A history cleared.")).toBeInTheDocument());
  expect(clearButton()).toHaveFocus();
  expect(document.querySelector("dialog[open]")).toBeNull();
});

it("keeps the history and shows a safe error when the clear fails", async () => {
  clear.mockRejectedValue(new ClearQaHistoryError("FAILED"));
  await renderPanel();

  fireEvent.click(clearButton());
  await act(async () => fireEvent.click(confirmButton()));

  expect(within(dialog()).getByRole("alert", { hidden: true })).toHaveTextContent(
    "We couldn't clear the Q&A history. Please try again.",
  );
  expect(dialog()).toHaveAttribute("open");
  expect(screen.getByText("Bakery bread?")).toBeInTheDocument();
  expect(screen.queryByText("Q&A history cleared.")).not.toBeInTheDocument();
  expect(confirmButton()).toBeEnabled();
});

it("sends a signed-out user to sign in and back to this analysis", async () => {
  clear.mockRejectedValue(new ClearQaHistoryError("AUTHENTICATION_REQUIRED"));
  await renderPanel();

  fireEvent.click(clearButton());
  await act(async () => fireEvent.click(confirmButton()));

  expect(mockReplace).toHaveBeenCalledWith("/login?next=%2Fanalysis-targets%2Ftarget-a");
  expect(screen.getByText("Bakery bread?")).toBeInTheDocument();
});

it("cannot clear while a question is being answered, and the question cannot start while clearing", async () => {
  let finishAnswer: () => void = () => {};
  ask.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishAnswer = () =>
          resolve({
            targetId: props.targetId,
            outcome: "out_of_scope",
            answer: "Only reviews.",
            citedReviewIds: [],
          });
      }),
  );
  await renderPanel();

  fireEvent.change(screen.getByRole("textbox", { name: /Question/ }), {
    target: { value: "Weather?" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Ask question" }));
  await waitFor(() => expect(clearButton()).toBeDisabled());
  await act(async () => finishAnswer());
  await waitFor(() => expect(clearButton()).toBeEnabled());

  let finishClear: () => void = () => {};
  clear.mockImplementation(() => new Promise((resolve) => (finishClear = () => resolve(2))));
  fireEvent.click(clearButton());
  fireEvent.click(confirmButton());
  await waitFor(() => expect(confirmButton()).toHaveTextContent("Clearing…"));
  expect(screen.getByRole("button", { name: "Ask question" })).toBeDisabled();
  expect(within(dialog()).getByRole("button", { name: "Cancel", hidden: true })).toBeDisabled();
  load.mockResolvedValue([]);
  await act(async () => finishClear());
  await waitFor(() => expect(screen.getByText("Q&A history cleared.")).toBeInTheDocument());
  expect(screen.getByRole("button", { name: "Ask question" })).toBeEnabled();
});
