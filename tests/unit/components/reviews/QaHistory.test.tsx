import { Activity } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ReviewQuestions, type HistoryActionControls } from "@/components/reviews/ReviewQuestions";
import { QaHistory } from "@/components/reviews/QaHistory";
import { Button } from "@/components/ui/Button";
import { loadQaHistory, type SavedQaExchange } from "@/lib/api/qa-history";
import { askReviewQuestion, ReviewQuestionError } from "@/lib/api/review-questions";

const mockReplace = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace, bfcacheId: "page" }),
}));
jest.mock("@/lib/api/qa-history", () => ({ loadQaHistory: jest.fn() }));
jest.mock("@/lib/api/review-questions", () => ({
  ...jest.requireActual("@/lib/api/review-questions"),
  askReviewQuestion: jest.fn(),
}));
const load = jest.mocked(loadQaHistory);
const ask = jest.mocked(askReviewQuestion);
const props = {
  userId: "user-a",
  targetId: "target-a",
  targetName: "Bakery",
  reviewsAvailable: true,
};
const row = (question: string, index = 1): SavedQaExchange => ({
  id: `eeeeeeee-eeee-4eee-8eee-${String(index).padStart(12, "0")}`,
  question,
  answer: `Response for ${question}`,
  outcome: "insufficient_evidence",
  citedReviewIds: [],
  createdAt: "2026-11-28T10:00:00Z",
});
beforeEach(() => {
  jest.clearAllMocks();
  load.mockReset();
  load.mockResolvedValue([]);
});

// Stand-in for S3-008's separate component; runClear wraps a successful DELETE.
const historyAction = ({ disabled, runClear }: HistoryActionControls) => (
  <Button variant="outline" disabled={disabled} onClick={() => void runClear(async () => {})}>
    Clear history
  </Button>
);

it("empties saved history and the current answer after a confirmed clear, preserving the draft", async () => {
  const saved = row("Bakery bread?");
  load.mockResolvedValue([saved]);
  render(<ReviewQuestions {...props} historyActions={historyAction} />);
  await screen.findByText("Bakery bread?");
  ask.mockResolvedValue({
    targetId: props.targetId,
    outcome: saved.outcome,
    answer: "Current response",
    citedReviewIds: [],
    historyId: row("Latest?", 2).id,
  });
  fireEvent.change(screen.getByRole("textbox", { name: /Question/ }), {
    target: { value: "Latest?" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Ask question" }));
  await screen.findByText("Current response");
  fireEvent.change(screen.getByRole("textbox", { name: /Question/ }), {
    target: { value: "Next draft" },
  });
  load.mockResolvedValue([]);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Clear history" })));
  expect(screen.queryByText("Current response")).not.toBeInTheDocument();
  expect(screen.queryByText("Bakery bread?")).not.toBeInTheDocument();
  expect(screen.getByText(/No saved Q&A yet/)).toBeVisible();
  expect(screen.getByRole("textbox", { name: /Question/ })).toHaveValue("Next draft");
  await waitFor(() => expect(load).toHaveBeenCalledTimes(3));
});

it("discards a pre-clear GET that resolves after clearing", async () => {
  let resolve!: (saved: SavedQaExchange[]) => void;
  load.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  render(<ReviewQuestions {...props} historyActions={historyAction} />);
  const signal = load.mock.calls[0][1];
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Clear history" })));
  expect(signal.aborted).toBe(true);
  expect(screen.getByText(/No saved Q&A yet/)).toBeVisible();
  await act(async () => resolve([row("Deleted question?")]));
  expect(screen.queryByText("Deleted question?")).not.toBeInTheDocument();
});

it("disables clearing during answer generation and guards the success callback", async () => {
  const saved = row("Bakery bread?");
  load.mockResolvedValue([saved]);
  let controls!: HistoryActionControls;
  let finish!: (answer: Awaited<ReturnType<typeof askReviewQuestion>>) => void;
  ask.mockImplementationOnce(
    () =>
      new Promise((done) => {
        finish = done;
      }),
  );
  render(
    <ReviewQuestions
      {...props}
      historyActions={(value) => {
        controls = value;
        return historyAction(value);
      }}
    />,
  );
  await screen.findByText("Bakery bread?");
  fireEvent.change(screen.getByRole("textbox", { name: /Question/ }), {
    target: { value: "New question?" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Ask question" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Clear history" })).toBeDisabled());
  await act(async () => controls.runClear(async () => {}));
  expect(screen.getByText("Bakery bread?")).toBeVisible();
  await act(async () =>
    finish({
      targetId: props.targetId,
      outcome: "insufficient_evidence",
      answer: "Still active",
      citedReviewIds: [],
    }),
  );
  expect(screen.getByText("Still active")).toBeVisible();
});

it("does not clear a new target through a previous target's callback", async () => {
  let controls!: HistoryActionControls;
  load.mockResolvedValue([row("Bakery bread?")]);
  const renderActions = (value: HistoryActionControls) => {
    controls = value;
    return historyAction(value);
  };
  const view = render(<ReviewQuestions {...props} historyActions={renderActions} />);
  await screen.findByText("Bakery bread?");
  const oldCallback = controls.runClear;
  load.mockResolvedValue([row("Cafe espresso?")]);
  view.rerender(<ReviewQuestions {...props} targetId="target-b" historyActions={renderActions} />);
  await screen.findByText("Cafe espresso?");
  await act(async () => oldCallback(async () => {}));
  expect(screen.getByText("Cafe espresso?")).toBeVisible();
  expect(controls.targetId).toBe("target-b");
});

it("blocks submissions and duplicate clears before a pending DELETE settles, then allows asking", async () => {
  let controls!: HistoryActionControls;
  let finish!: () => void;
  const deletion = jest.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(
    <ReviewQuestions
      {...props}
      historyActions={(value) => {
        controls = value;
        return historyAction(value);
      }}
    />,
  );
  await screen.findByText(/No saved Q&A yet/);
  fireEvent.change(screen.getByRole("textbox", { name: /Question/ }), {
    target: { value: "After deletion?" },
  });
  let clearing!: Promise<boolean>;
  await act(async () => {
    clearing = controls.runClear(deletion);
    fireEvent.submit(view.container.querySelector("form")!);
  });
  expect(deletion).toHaveBeenCalledTimes(1);
  expect(ask).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Ask question" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Clear history" })).toBeDisabled();
  expect(screen.getByText(/Please wait before asking/)).toBeVisible();
  fireEvent.keyDown(screen.getByRole("textbox", { name: /Question/ }), { key: "Enter" });
  const duplicate = jest.fn(async () => {});
  expect(await controls.runClear(duplicate)).toBe(false);
  expect(duplicate).not.toHaveBeenCalled();
  await act(async () => {
    finish();
    expect(await clearing).toBe(true);
  });
  expect(screen.getByRole("button", { name: "Ask question" })).toBeEnabled();
  ask.mockResolvedValueOnce({
    targetId: props.targetId,
    outcome: "insufficient_evidence",
    answer: "New response",
    citedReviewIds: [],
  });
  fireEvent.click(screen.getByRole("button", { name: "Ask question" }));
  expect(await screen.findByText("New response")).toBeVisible();
});

it("preserves history and releases the guard when DELETE fails", async () => {
  let controls!: HistoryActionControls;
  load.mockResolvedValue([row("Keep this question?")]);
  render(
    <ReviewQuestions
      {...props}
      historyActions={(value) => {
        controls = value;
        return historyAction(value);
      }}
    />,
  );
  await screen.findByText("Keep this question?");
  const failure = new Error("DELETE failed");
  await act(async () => {
    await expect(
      controls.runClear(async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
  });
  expect(screen.getByText("Keep this question?")).toBeVisible();
  expect(screen.getByRole("button", { name: "Ask question" })).toBeEnabled();
});

it("an old Activity DELETE cannot clear restored history or release a newer DELETE guard", async () => {
  let controls!: HistoryActionControls;
  const actions = (value: HistoryActionControls) => {
    controls = value;
    return historyAction(value);
  };
  const content = (mode: "visible" | "hidden") => (
    <Activity mode={mode}>
      <ReviewQuestions {...props} historyActions={actions} />
    </Activity>
  );
  const view = render(content("visible"));
  await screen.findByText(/No saved Q&A yet/);
  let resolveOld!: () => void;
  let oldClear!: Promise<boolean>;
  let oldSignal!: AbortSignal;
  await act(async () => {
    oldClear = controls.runClear((signal) => {
      oldSignal = signal;
      return new Promise<void>((done) => {
        resolveOld = done;
      });
    });
  });
  view.rerender(content("hidden"));
  expect(oldSignal.aborted).toBe(true);
  load.mockResolvedValue([row("Restored history?")]);
  view.rerender(content("visible"));
  await screen.findByText("Restored history?");
  let resolveNew!: () => void;
  let newClear!: Promise<boolean>;
  await act(async () => {
    newClear = controls.runClear(
      () =>
        new Promise<void>((done) => {
          resolveNew = done;
        }),
    );
  });
  await act(async () => {
    resolveOld();
    expect(await oldClear).toBe(false);
  });
  expect(screen.getByText("Restored history?")).toBeVisible();
  expect(screen.getByRole("button", { name: "Ask question" })).toBeDisabled();
  load.mockResolvedValue([]);
  await act(async () => {
    resolveNew();
    expect(await newClear).toBe(true);
  });
  expect(screen.getByRole("button", { name: "Ask question" })).toBeEnabled();
});

it("does not invite questions when asking is unavailable and history is empty", async () => {
  render(<ReviewQuestions {...props} reviewsAvailable={false} />);
  expect(await screen.findByText("No saved Q&A history for this analysis.")).toBeVisible();
  expect(screen.queryByText(/Ask a question above/)).not.toBeInTheDocument();
});

it("explains where the latest exchange appears when it is the only saved response", async () => {
  const exchange = row("Bakery bread?");
  load.mockResolvedValue([exchange]);
  render(<QaHistory targetId={props.targetId} reviews={[]} currentHistoryId={exchange.id} />);
  expect(await screen.findByText("Your latest saved response is shown above.")).toBeVisible();
  expect(screen.queryByRole("list", { name: "Saved Q&A exchanges" })).not.toBeInTheDocument();
});

it("restores every exchange in server order on reopen, even when asking is unavailable", async () => {
  load.mockResolvedValue([row("Bakery bread?"), row("Bakery queue?", 2)]);
  const view = render(<ReviewQuestions {...props} reviewsAvailable={false} />);
  const list = await screen.findByRole("list", { name: "Saved Q&A exchanges" });
  expect(
    within(list)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual([expect.stringContaining("Bakery bread?"), expect.stringContaining("Bakery queue?")]);
  view.unmount();
  render(<ReviewQuestions {...props} />);
  expect(await screen.findByText("Bakery bread?")).toBeVisible();
  expect(load).toHaveBeenCalledTimes(2);
  expect(ask).not.toHaveBeenCalled();
});

it("puts collapsed question-only history after the composer and expands each response independently", async () => {
  const first = row("Bakery bread?");
  const second = row("Bakery queue?", 2);
  load.mockResolvedValue([first, second]);
  render(<ReviewQuestions {...props} />);
  const history = await screen.findByRole("region", { name: "Saved Q&A history" });
  const summary = await screen.findByText(first.question, { exact: true });
  expect(summary.tagName).toBe("SUMMARY");
  expect(
    screen.getByRole("textbox", { name: /Question/ }).compareDocumentPosition(history) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByText(first.answer)).not.toBeVisible();
  expect(screen.getByText(second.answer)).not.toBeVisible();
  fireEvent.click(summary);
  expect(screen.getByText(first.answer)).toBeVisible();
  expect(screen.getByText(second.answer)).not.toBeVisible();
  fireEvent.click(summary);
  expect(screen.getByText(first.answer)).not.toBeVisible();
  expect(ask).not.toHaveBeenCalled();
});

it("replaces history across targets and accounts and ignores a late old response", async () => {
  let resolve!: (saved: SavedQaExchange[]) => void;
  load.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const view = render(<ReviewQuestions {...props} />);
  const oldSignal = load.mock.calls[0][1];
  load.mockResolvedValue([row("Cafe espresso?")]);
  view.rerender(<ReviewQuestions {...props} targetId="target-b" targetName="Cafe" />);
  expect(await screen.findByText("Cafe espresso?")).toBeVisible();
  expect(oldSignal.aborted).toBe(true);
  await act(async () => resolve([row("Bakery bread?")]));
  expect(screen.queryByText("Bakery bread?")).not.toBeInTheDocument();
  load.mockResolvedValue([]);
  view.rerender(<ReviewQuestions {...props} userId="user-b" targetId="target-b" />);
  expect(await screen.findByText(/No saved Q&A yet/)).toBeVisible();
  expect(screen.queryByText("Cafe espresso?")).not.toBeInTheDocument();
});

it("refetches when an Activity page becomes visible again", async () => {
  load.mockResolvedValue([row("Bakery bread?")]);
  const view = render(
    <Activity mode="visible">
      <ReviewQuestions {...props} />
    </Activity>,
  );
  await screen.findByText("Bakery bread?");
  view.rerender(
    <Activity mode="hidden">
      <ReviewQuestions {...props} />
    </Activity>,
  );
  load.mockResolvedValue([row("Bakery queue?")]);
  view.rerender(
    <Activity mode="visible">
      <ReviewQuestions {...props} />
    </Activity>,
  );
  expect(await screen.findByText("Bakery queue?")).toBeVisible();
  expect(screen.queryByText("Bakery bread?")).not.toBeInTheDocument();
});

it("shows loading, a safe error, and retries without spending an answer attempt", async () => {
  load.mockRejectedValueOnce(new Error("PRIVATE_DIAGNOSTIC"));
  render(<ReviewQuestions {...props} />);
  expect(screen.getByRole("status", { name: "Loading Q&A history" })).toBeVisible();
  expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't load the Q&A history.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(/No saved Q&A yet/)).toBeVisible();
  expect(ask).not.toHaveBeenCalled();
});

it("redirects an expired session without showing protected history", async () => {
  load.mockRejectedValue(new ReviewQuestionError("AUTHENTICATION_REQUIRED", "Sign in"));
  render(<ReviewQuestions {...props} />);
  await waitFor(() =>
    expect(mockReplace).toHaveBeenCalledWith("/login?next=%2Fanalysis-targets%2Ftarget-a"),
  );
  expect(screen.queryByRole("list", { name: "Saved Q&A exchanges" })).not.toBeInTheDocument();
});

it("times out a stalled load, ignores its late response, and allows retry", async () => {
  jest.useFakeTimers();
  try {
    let resolve!: (saved: SavedQaExchange[]) => void;
    load.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    render(<ReviewQuestions {...props} />);
    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("We couldn't load the Q&A history.");
    expect(load.mock.calls[0][1].aborted).toBe(true);
    await act(async () => resolve([row("Too late?")]));
    expect(screen.queryByText("Too late?")).not.toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })));
    expect(screen.getByText(/No saved Q&A yet/)).toBeVisible();
  } finally {
    jest.useRealTimers();
  }
});

it("keeps earlier exchanges after asking again without duplicating the latest response", async () => {
  const first = row("Bakery bread?");
  const second = row("Bakery queue?", 2);
  load.mockResolvedValue([first]);
  render(<ReviewQuestions {...props} />);
  await screen.findByText("Bakery bread?");
  ask.mockResolvedValue({
    targetId: props.targetId,
    outcome: second.outcome,
    answer: second.answer,
    citedReviewIds: [],
    historyId: second.id,
  });
  load.mockResolvedValue([first, second]);
  fireEvent.change(screen.getByRole("textbox", { name: /Question/ }), {
    target: { value: second.question },
  });
  fireEvent.click(screen.getByRole("button", { name: "Ask question" }));
  await screen.findByText(second.answer);
  await waitFor(() =>
    expect(screen.queryByRole("status", { name: "Loading Q&A history" })).not.toBeInTheDocument(),
  );
  expect(screen.getAllByText(second.answer)).toHaveLength(1);
  expect(screen.getByText("Bakery bread?")).toBeVisible();
});

it("renders saved text safely and resolves supporting evidence only within the active target", async () => {
  const id = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
  load.mockResolvedValue([
    {
      ...row("<script>private()</script>"),
      outcome: "answered",
      answer: `Bread [${id}]`,
      citedReviewIds: [id],
    },
  ]);
  const { container } = render(
    <ReviewQuestions
      {...props}
      reviews={[
        { id, analysisTargetId: "target-b", text: "FOREIGN_REVIEW", rating: 5, reviewDate: null },
      ]}
    />,
  );
  expect(await screen.findByText("<script>private()</script>")).toBeVisible();
  fireEvent.click(screen.getByText("<script>private()</script>"));
  expect(screen.getByText("Bread [1]")).toBeVisible();
  expect(screen.queryByText("FOREIGN_REVIEW")).not.toBeInTheDocument();
  expect(container.querySelector("script")).toBeNull();
});
