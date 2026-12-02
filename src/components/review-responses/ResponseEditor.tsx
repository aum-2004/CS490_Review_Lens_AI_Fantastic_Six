"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Spinner } from "@/components/shared/Spinner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Textarea } from "@/components/ui/Textarea";
import { formatReviewText } from "@/lib/reviews/format-review-text";
import type { ReviewResponse } from "@/types/review-response";
import type { ReviewDisplay } from "@/components/reviews/ReviewList";

export type ResponseEditorProps = {
  review: ReviewDisplay;
  response: ReviewResponse | null;
  pending: boolean;
  error: string | null;
  onSave(text: string): Promise<void>;
  onDelete(): Promise<void>;
  onClose(): void;
};

const WHITESPACE =
  "\\u0009-\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF";
const EDGE_WHITESPACE = new RegExp(`^[${WHITESPACE}]+|[${WHITESPACE}]+$`, "gu");
const INVISIBLE_ONLY = new RegExp(`^[${WHITESPACE}\\u200B\\u200C\\u200D\\u2060]*$`, "u");
const INVALID_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u;

function hasUnpairedSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function normalizeDraft(value: string): string {
  return value.replace(EDGE_WHITESPACE, "");
}

function validateDraft(value: string): { normalized: string; error: string | null; count: number } {
  if (hasUnpairedSurrogate(value) || INVALID_CONTROL.test(value)) {
    return {
      normalized: normalizeDraft(value),
      error: "Responses can't contain invalid control characters.",
      count: Array.from(normalizeDraft(value)).length,
    };
  }
  const normalized = normalizeDraft(value);
  const count = Array.from(normalized).length;
  if (count === 0 || INVISIBLE_ONLY.test(normalized)) {
    return { normalized, error: "Enter a response with visible text.", count };
  }
  if (count > 4_000) {
    return { normalized, error: "Responses can be up to 4,000 characters.", count };
  }
  return { normalized, error: null, count };
}

function ResponseEditorContent({
  review,
  response,
  pending,
  error,
  onSave,
  onDelete,
  onClose,
}: ResponseEditorProps) {
  const textareaId = useId();
  const helpId = useId();
  const validationId = useId();
  const deleteTitleId = useId();
  const deleteDescriptionId = useId();
  const discardTitleId = useId();
  const discardDescriptionId = useId();
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const discardDialog = useRef<HTMLDialogElement>(null);
  const deleteCancel = useRef<HTMLButtonElement>(null);
  const discardCancel = useRef<HTMLButtonElement>(null);
  const saveInFlight = useRef(false);
  const deleteInFlight = useRef(false);
  const copyInFlight = useRef(false);
  const mounted = useRef(false);
  const identityEpoch = useRef(0);
  const incomingBaseline = response?.responseText ?? "";
  const [persistedText, setPersistedText] = useState(incomingBaseline);
  const [draft, setDraft] = useState(incomingBaseline);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [localOperation, setLocalOperation] = useState<"save" | "copy" | "delete" | null>(null);
  if (persistedText !== incomingBaseline) {
    setPersistedText(incomingBaseline);
    if (draft === persistedText) setDraft(incomingBaseline);
  }

  const validation = validateDraft(draft);
  const dirty = draft !== incomingBaseline;
  const controlsDisabled = pending || localOperation !== null;

  useEffect(() => {
    mounted.current = true;
    const currentDeleteDialog = deleteDialog.current;
    const currentDiscardDialog = discardDialog.current;
    return () => {
      mounted.current = false;
      identityEpoch.current += 1;
      if (currentDeleteDialog?.open) currentDeleteDialog.close();
      if (currentDiscardDialog?.open) currentDiscardDialog.close();
    };
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const protectUnsavedDraft = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", protectUnsavedDraft);
    return () => window.removeEventListener("beforeunload", protectUnsavedDraft);
  }, [dirty]);

  useEffect(() => {
    if (deleteOpen) {
      deleteDialog.current?.showModal();
      deleteCancel.current?.focus();
    }
  }, [deleteOpen]);

  useEffect(() => {
    if (discardOpen) {
      discardDialog.current?.showModal();
      discardCancel.current?.focus();
    }
  }, [discardOpen]);

  const closeDelete = () => {
    if (deleteInFlight.current || pending) return;
    deleteDialog.current?.close();
    setDeleteOpen(false);
    setActionError(null);
  };

  const closeDiscard = () => {
    discardDialog.current?.close();
    setDiscardOpen(false);
  };

  const requestClose = () => {
    if (controlsDisabled) return;
    if (dirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saveInFlight.current || pending) return;
    const checked = validateDraft(draft);
    if (checked.error) {
      setValidationError(checked.error);
      setAnnouncement("");
      return;
    }
    saveInFlight.current = true;
    setLocalOperation("save");
    const epoch = identityEpoch.current;
    setValidationError(null);
    setActionError(null);
    setAnnouncement("");
    try {
      await onSave(checked.normalized);
      if (mounted.current && epoch === identityEpoch.current) {
        setDraft(checked.normalized);
        setAnnouncement("Response saved.");
      }
    } catch {
      if (mounted.current && epoch === identityEpoch.current) {
        setActionError(
          "We couldn't save the response. Your draft is still here. Please try again.",
        );
      }
    } finally {
      saveInFlight.current = false;
      if (mounted.current && epoch === identityEpoch.current) setLocalOperation(null);
    }
  };

  const copySaved = async () => {
    if (!response || copyInFlight.current || controlsDisabled) return;
    copyInFlight.current = true;
    setLocalOperation("copy");
    const epoch = identityEpoch.current;
    setActionError(null);
    setAnnouncement("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error();
      await navigator.clipboard.writeText(response.responseText);
      if (mounted.current && epoch === identityEpoch.current) {
        setAnnouncement("Saved response copied to the clipboard.");
      }
    } catch {
      if (mounted.current && epoch === identityEpoch.current) {
        setActionError(
          "We couldn't copy the saved response. Select the text and copy it manually.",
        );
      }
    } finally {
      copyInFlight.current = false;
      if (mounted.current && epoch === identityEpoch.current) setLocalOperation(null);
    }
  };

  const confirmDelete = async () => {
    if (!response || deleteInFlight.current || pending) return;
    deleteInFlight.current = true;
    setLocalOperation("delete");
    const epoch = identityEpoch.current;
    setActionError(null);
    setAnnouncement("");
    try {
      await onDelete();
      if (mounted.current && epoch === identityEpoch.current) {
        deleteDialog.current?.close();
        setDeleteOpen(false);
        onClose();
      }
    } catch {
      if (mounted.current && epoch === identityEpoch.current) {
        setActionError("We couldn't delete the response. It is still saved. Please try again.");
      }
    } finally {
      deleteInFlight.current = false;
      if (mounted.current && epoch === identityEpoch.current) setLocalOperation(null);
    }
  };

  return (
    <Card aria-labelledby={`${textareaId}-title`} className="space-y-5">
      <div className="space-y-1">
        <h2 id={`${textareaId}-title`} className="text-xl font-semibold">
          {response ? "Edit response" : "Write a response"}
        </h2>
        <p className="text-sm text-muted-foreground">
          Responses are saved privately in ReviewLens. Copying does not publish to Google.
        </p>
      </div>

      <section
        aria-label="Original review"
        className="space-y-2 rounded-lg border border-border p-4"
      >
        <h3 className="font-medium">Original review</h3>
        <p className="font-medium">{review.rating} out of 5</p>
        <p className="max-w-prose whitespace-pre-wrap break-words">
          {formatReviewText(review.text)}
        </p>
        {review.reviewerName && (
          <p className="break-words text-sm text-muted-foreground">{review.reviewerName}</p>
        )}
        {review.reviewDate && (
          <time className="text-sm text-muted-foreground" dateTime={review.reviewDate}>
            {review.reviewDate.slice(0, 10)}
          </time>
        )}
      </section>

      <form onSubmit={save} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <label htmlFor={textareaId} className="text-sm font-medium">
            Your response *
          </label>
          <Textarea
            id={textareaId}
            value={draft}
            disabled={controlsDisabled}
            aria-required="true"
            aria-invalid={validationError ? "true" : undefined}
            aria-describedby={`${helpId}${validationError ? ` ${validationId}` : ""}`}
            onChange={(event) => {
              setDraft(event.target.value);
              setValidationError(null);
              setActionError(null);
              setAnnouncement("");
            }}
          />
          <div
            id={helpId}
            className="flex flex-wrap justify-between gap-2 text-sm text-muted-foreground"
          >
            <span>Plain text, 1–4,000 characters after trimming.</span>
            <span aria-live="polite">{validation.count.toLocaleString()} / 4,000</span>
          </div>
          {validationError && (
            <p id={validationId} role="alert" className="text-sm text-destructive">
              {validationError}
            </p>
          )}
        </div>

        {(error || actionError) && !deleteOpen && (
          <p role="alert" className="text-sm text-destructive">
            {actionError ?? error}
          </p>
        )}
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          {announcement}
        </p>

        <div className="flex flex-wrap justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {response && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={controlsDisabled}
                  onClick={copySaved}
                >
                  Copy saved response
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={controlsDisabled}
                  onClick={() => {
                    setActionError(null);
                    setDeleteOpen(true);
                  }}
                >
                  Delete response
                </Button>
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={controlsDisabled}
              onClick={requestClose}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={controlsDisabled}>
              {controlsDisabled && <Spinner />}
              {pending || localOperation === "save" ? "Saving…" : "Save response"}
            </Button>
          </div>
        </div>
      </form>

      <dialog
        ref={discardDialog}
        aria-labelledby={discardTitleId}
        aria-describedby={discardDescriptionId}
        className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-lg border border-border bg-card p-6 text-card-foreground shadow-xl backdrop:bg-black/60"
        onCancel={(event) => {
          event.preventDefault();
          closeDiscard();
        }}
      >
        <h2 id={discardTitleId} className="text-xl font-semibold">
          Discard unsaved changes?
        </h2>
        <p id={discardDescriptionId} className="my-4">
          Your unsaved response changes will be lost. The original review will remain unchanged.
        </p>
        <div className="flex justify-end gap-3">
          <Button ref={discardCancel} type="button" variant="outline" onClick={closeDiscard}>
            Keep editing
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              discardDialog.current?.close();
              setDiscardOpen(false);
              onClose();
            }}
          >
            Discard changes
          </Button>
        </div>
      </dialog>

      <dialog
        ref={deleteDialog}
        aria-labelledby={deleteTitleId}
        aria-describedby={deleteDescriptionId}
        className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-lg border border-border bg-card p-6 text-card-foreground shadow-xl backdrop:bg-black/60"
        onCancel={(event) => {
          event.preventDefault();
          closeDelete();
        }}
      >
        <h2 id={deleteTitleId} className="text-xl font-semibold">
          Delete saved response?
        </h2>
        <p id={deleteDescriptionId} className="my-4">
          This removes only the saved response. The original review remains in this analysis.
        </p>
        {actionError && (
          <p role="alert" className="mb-4 text-sm text-destructive">
            {actionError}
          </p>
        )}
        <div className="flex justify-end gap-3">
          <Button
            ref={deleteCancel}
            type="button"
            variant="outline"
            disabled={controlsDisabled}
            onClick={closeDelete}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={controlsDisabled}
            onClick={confirmDelete}
          >
            {pending || localOperation === "delete" ? "Deleting…" : "Delete response"}
          </Button>
        </div>
      </dialog>
    </Card>
  );
}

export function ResponseEditor(props: ResponseEditorProps) {
  // G-005 owns the outer account/target key. Within that boundary, only a review change resets
  // editor-local state; persisted response reconciliation must not discard a dirty draft.
  return <ResponseEditorContent key={props.review.id} {...props} />;
}
