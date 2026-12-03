import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode, useState } from "react";
import {
  ResponseEditor,
  type ResponseEditorProps,
} from "@/components/review-responses/ResponseEditor";
import type { ReviewResponse } from "@/types/review-response";

const review = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  text: "Helpful <script>alert('xss')</script><br>Second line",
  rating: 4,
  reviewerName: "Pat Reviewer",
  reviewDate: "2026-12-01T00:00:00Z",
};
const savedResponse: ReviewResponse = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  analysisTargetId: "11111111-1111-4111-8111-111111111111",
  reviewId: review.id,
  responseText: "Persisted response",
  status: "draft",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
};

const defaults: ResponseEditorProps = {
  review,
  response: null,
  pending: false,
  error: null,
  onSave: jest.fn().mockResolvedValue(undefined),
  onDelete: jest.fn().mockResolvedValue(undefined),
  onClose: jest.fn(),
};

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
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: jest.fn().mockResolvedValue(undefined) },
  });
});

function renderEditor(overrides: Partial<ResponseEditorProps> = {}) {
  return render(<ResponseEditor {...defaults} {...overrides} />);
}

function textarea() {
  return screen.getByRole("textbox", { name: "Your response *" });
}

describe("ResponseEditor", () => {
  test("renders the original review and potentially unsafe text as plain text", () => {
    const { container } = renderEditor();
    expect(screen.getByRole("region", { name: "Original review" })).toHaveTextContent(
      "Helpful <script>alert('xss')</script> Second line",
    );
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText("Pat Reviewer")).toBeInTheDocument();
    expect(screen.getByText("2026-12-01")).toHaveAttribute("datetime", review.reviewDate);
  });

  test("normalizes edges, preserves emoji and multiline text, and saves once", async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    renderEditor({ onSave });
    fireEvent.change(textarea(), { target: { value: " \u00A0Thanks 👍\nCome again.\u3000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save response" }));
    fireEvent.click(screen.getByRole("button", { name: /Save response|Saving/ }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith("Thanks 👍\nCome again.");
    expect(await screen.findByRole("status")).toHaveTextContent("Response saved.");
  });

  test.each([
    ["blank", " \t\n ", "Enter a response with visible text."],
    ["invisible-only", "\u200B\u200C\u200D\u2060\uFEFF", "Enter a response with visible text."],
    ["NUL", "hello\u0000world", "Responses can't contain invalid control characters."],
    ["vertical tab", "hello\u000Bworld", "Responses can't contain invalid control characters."],
    ["unpaired surrogate", "hello\uD800", "Responses can't contain invalid control characters."],
    ["too long", "👍".repeat(4_001), "Responses can be up to 4,000 characters."],
  ])("rejects %s input without persistence", async (_label, value, message) => {
    const onSave = jest.fn();
    renderEditor({ onSave });
    fireEvent.change(textarea(), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Save response" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(onSave).not.toHaveBeenCalled();
  });

  test("counts Unicode code points and accepts the exact 4,000 boundary", async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    renderEditor({ onSave });
    const boundary = "👍".repeat(4_000);
    fireEvent.change(textarea(), { target: { value: boundary } });
    expect(screen.getByText("4,000 / 4,000")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save response" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(boundary));
  });

  test("preserves meaningful internal whitespace and format invisibles", async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    renderEditor({ onSave });
    const meaningful = "First\tpart\nVisible\u200B\u200C\u200D\u2060text";
    fireEvent.change(textarea(), { target: { value: meaningful } });
    fireEvent.click(screen.getByRole("button", { name: "Save response" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(meaningful));
  });

  test("retains the draft and reports a safe error when save rejects", async () => {
    const onSave = jest.fn().mockRejectedValue(new Error("private persistence detail"));
    renderEditor({ onSave });
    fireEvent.change(textarea(), { target: { value: "Keep this draft" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save response" })));
    expect(textarea()).toHaveValue("Keep this draft");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "We couldn't save the response. Your draft is still here. Please try again.",
    );
    expect(screen.queryByText(/private persistence/)).not.toBeInTheDocument();
  });

  test("uses the controlled pending state to disable every mutation control", () => {
    renderEditor({ response: savedResponse, pending: true });
    expect(textarea()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Copy saved response" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete response" })).toBeDisabled();
  });

  test("copies only the persisted response after the clipboard write succeeds", async () => {
    const writeText = jest.mocked(navigator.clipboard.writeText);
    renderEditor({ response: savedResponse });
    fireEvent.change(textarea(), { target: { value: "Unsaved draft must not be copied" } });
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Copy saved response" })),
    );
    expect(writeText).toHaveBeenCalledWith("Persisted response");
    expect(screen.getByRole("status")).toHaveTextContent("Saved response copied to the clipboard.");
  });

  test.each(["unavailable", "rejected"])("handles a(n) %s clipboard safely", async (kind) => {
    if (kind === "unavailable") {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    } else {
      jest.mocked(navigator.clipboard.writeText).mockRejectedValue(new Error("denied"));
    }
    renderEditor({ response: savedResponse });
    fireEvent.change(textarea(), { target: { value: "Unsaved draft must not be copied" } });
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Copy saved response" })),
    );
    if (kind === "rejected") {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Persisted response");
    }
    expect(screen.getByRole("alert")).toHaveTextContent(
      "We couldn't copy the saved response. Please try again.",
    );
    expect(textarea()).toHaveValue("Unsaved draft must not be copied");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  test("protects unsaved changes on Cancel and supports discard or continued editing", () => {
    const onClose = jest.fn();
    renderEditor({ response: savedResponse, onClose });
    fireEvent.change(textarea(), { target: { value: "Changed" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const dialog = screen.getByRole("dialog", { name: "Discard unsaved changes?" });
    expect(dialog).toHaveTextContent("The original review will remain unchanged.");
    expect(within(dialog).getByRole("button", { name: "Keep editing" })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(textarea()).toHaveValue("Changed");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard changes" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("protects a dirty draft from browser unload", () => {
    renderEditor({ response: savedResponse });
    const cleanUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);

    fireEvent.change(textarea(), { target: { value: "Unsaved" } });
    const dirtyUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyUnload);
    expect(dirtyUnload.defaultPrevented).toBe(true);
  });

  test("closes immediately when there are no unsaved changes", () => {
    const onClose = jest.fn();
    renderEditor({ response: savedResponse, onClose });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("dialog", { name: "Discard unsaved changes?" }),
    ).not.toBeInTheDocument();
  });

  test("confirms deletion, explains the review remains, and closes only after success", async () => {
    const onDelete = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();
    renderEditor({ response: savedResponse, onDelete, onClose });
    fireEvent.click(screen.getByRole("button", { name: "Delete response" }));
    const dialog = screen.getByRole("dialog", { name: "Delete saved response?" });
    expect(dialog).toHaveTextContent("The original review remains in this analysis.");
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await act(async () =>
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete response" })),
    );
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("cancels delete by button or Escape without calling persistence", () => {
    const onDelete = jest.fn();
    renderEditor({ response: savedResponse, onDelete });
    fireEvent.click(screen.getByRole("button", { name: "Delete response" }));
    const dialog = screen.getByRole("dialog", { name: "Delete saved response?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(dialog).not.toHaveAttribute("open");

    fireEvent.click(screen.getByRole("button", { name: "Delete response" }));
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(dialog).not.toHaveAttribute("open");
    expect(onDelete).not.toHaveBeenCalled();
  });

  test("keeps the draft and confirmation open when deletion may have succeeded but reconciliation rejects", async () => {
    const onDelete = jest
      .fn()
      .mockRejectedValue(new Error("server deleted but controller reconciliation failed"));
    renderEditor({ response: savedResponse, onDelete });
    fireEvent.change(textarea(), { target: { value: "Unsaved draft to preserve" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete response" }));
    const dialog = screen.getByRole("dialog", { name: "Delete saved response?" });
    const confirm = within(dialog).getByRole("button", { name: "Delete response" });
    await act(async () => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveAttribute("open");
    expect(textarea()).toHaveValue("Unsaved draft to preserve");
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "We couldn't confirm deletion. Refresh to verify whether the response is still saved.",
    );
  });

  test("resets draft and ignores late completion when the selected review changes", async () => {
    let finishSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finishSave = resolve;
        }),
    );
    const { rerender } = renderEditor({ response: savedResponse, onSave });
    fireEvent.change(textarea(), { target: { value: "Old review draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Save response" }));
    rerender(
      <ResponseEditor
        {...defaults}
        review={{ ...review, id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", text: "New review" }}
      />,
    );
    expect(textarea()).toHaveValue("");
    await act(async () => finishSave());
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  test("shows controller-provided errors without changing the draft", () => {
    renderEditor({ response: savedResponse, error: "The server rejected this response safely." });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The server rejected this response safely.",
    );
    expect(textarea()).toHaveValue("Persisted response");
  });

  test("recovers successful and rejected saves under StrictMode", async () => {
    const onSave = jest
      .fn<Promise<void>, [string]>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("private detail"));
    render(
      <StrictMode>
        <ResponseEditor {...defaults} onSave={onSave} />
      </StrictMode>,
    );

    fireEvent.change(textarea(), { target: { value: "First" } });
    fireEvent.click(screen.getByRole("button", { name: "Save response" }));
    expect(await screen.findByText("Response saved.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save response" })).toBeEnabled();

    fireEvent.change(textarea(), { target: { value: "Second" } });
    fireEvent.click(screen.getByRole("button", { name: "Save response" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn't save the response. Your draft is still here. Please try again.",
    );
    expect(textarea()).toHaveValue("Second");
    expect(screen.getByRole("button", { name: "Save response" })).toBeEnabled();
  });

  test("recovers successful and rejected clipboard operations under StrictMode", async () => {
    const writeText = jest
      .mocked(navigator.clipboard.writeText)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("denied"));
    render(
      <StrictMode>
        <ResponseEditor {...defaults} response={savedResponse} />
      </StrictMode>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy saved response" }));
    expect(await screen.findByText("Saved response copied to the clipboard.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy saved response" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Copy saved response" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn't copy the saved response. Please try again.",
    );
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Copy saved response" })).toBeEnabled();
  });

  test("recovers a rejected delete under StrictMode and completes after parent reconciliation", async () => {
    const onClose = jest.fn();
    const onDelete = jest.fn<Promise<void>, []>().mockRejectedValueOnce(new Error("failed"));

    function ControlledDelete() {
      const [response, setResponse] = useState<ReviewResponse | null>(savedResponse);
      const reconcileDelete = async () => {
        if (onDelete.mock.calls.length === 0) return onDelete();
        setResponse(null);
        await Promise.resolve();
      };
      return (
        <ResponseEditor
          {...defaults}
          response={response}
          onDelete={reconcileDelete}
          onClose={onClose}
        />
      );
    }

    render(
      <StrictMode>
        <ControlledDelete />
      </StrictMode>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete response" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Delete saved response?" })).getByRole("button", {
        name: "Delete response",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn't confirm deletion. Refresh to verify whether the response is still saved.",
    );
    const retryDialog = screen.getByRole("dialog", { name: "Delete saved response?" });
    expect(within(retryDialog).getByRole("button", { name: "Delete response" })).toBeEnabled();
    fireEvent.click(
      within(retryDialog).getByRole("button", {
        name: "Delete response",
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  test("recovers controls when controlled pending clears under StrictMode", () => {
    const { rerender } = render(
      <StrictMode>
        <ResponseEditor {...defaults} response={savedResponse} pending />
      </StrictMode>,
    );
    expect(textarea()).toBeDisabled();
    rerender(
      <StrictMode>
        <ResponseEditor {...defaults} response={savedResponse} pending={false} />
      </StrictMode>,
    );
    expect(textarea()).toBeEnabled();
    expect(screen.getByRole("button", { name: "Save response" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Copy saved response" })).toBeEnabled();
  });

  test("preserves dirty drafts across same-review refreshes and status changes", () => {
    const { rerender } = renderEditor({ response: savedResponse });
    fireEvent.change(textarea(), { target: { value: "Unsaved local draft" } });
    rerender(
      <ResponseEditor
        {...defaults}
        response={{
          ...savedResponse,
          responseText: "Persisted elsewhere",
          status: "manually_posted",
          updatedAt: "2026-12-01T00:01:00Z",
        }}
      />,
    );
    expect(textarea()).toHaveValue("Unsaved local draft");
  });

  test("adopts refreshed persisted text when clean without remounting on status-only changes", () => {
    const { rerender } = renderEditor({ response: savedResponse });
    rerender(
      <ResponseEditor
        {...defaults}
        response={{
          ...savedResponse,
          responseText: "Refreshed persisted response",
          updatedAt: "2026-12-01T00:01:00Z",
        }}
      />,
    );
    expect(textarea()).toHaveValue("Refreshed persisted response");
    fireEvent.change(textarea(), { target: { value: "Dirty after refresh" } });
    rerender(
      <ResponseEditor
        {...defaults}
        response={{
          ...savedResponse,
          responseText: "Refreshed persisted response",
          status: "ready_to_post",
          updatedAt: "2026-12-01T00:02:00Z",
        }}
      />,
    );
    expect(textarea()).toHaveValue("Dirty after refresh");
  });

  test("handles create and edit when the controlled parent reconciles before resolving", async () => {
    const onSave = jest.fn<Promise<void>, [string]>();
    function ControlledSave() {
      const [response, setResponse] = useState<ReviewResponse | null>(null);
      const reconcileSave = async (text: string) => {
        onSave(text);
        setResponse((current) => ({
          ...savedResponse,
          ...(current ?? {}),
          responseText: text,
          updatedAt: current ? "2026-12-01T00:02:00Z" : savedResponse.updatedAt,
        }));
        await Promise.resolve();
      };
      return <ResponseEditor {...defaults} response={response} onSave={reconcileSave} />;
    }

    render(<ControlledSave />);
    fireEvent.change(textarea(), { target: { value: "Created response" } });
    fireEvent.click(screen.getByRole("button", { name: "Save response" }));
    expect(await screen.findByText("Response saved.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Edit response" })).toBeInTheDocument();
    expect(textarea()).toHaveValue("Created response");

    fireEvent.change(textarea(), { target: { value: "Edited response" } });
    fireEvent.click(screen.getByRole("button", { name: "Save response" }));
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith("Edited response"));
    expect(textarea()).toHaveValue("Edited response");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Discard unsaved changes?" })).toBeNull();
  });
});
