"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { ClearQaHistoryError, clearQaHistory } from "@/lib/api/clear-qa-history";
import type { HistoryActionControls } from "./ReviewQuestions";

/** How long a confirmed clear is announced by the remounted button (see below). */
const ANNOUNCE_WINDOW_MS = 5_000;
/**
 * A successful clear re-keys the history panel (S3-007), which remounts this button. The remounted
 * button reads this note once, announces the clear and takes focus back from the closed dialog.
 */
const recentClears = new Map<string, number>();

/**
 * S3-008: "Clear Q&A history" for the active analysis, shown in the Saved Q&A history panel through
 * S3-007's `historyActions` slot. The DELETE runs inside `runClear`, so asking and clearing never
 * overlap. Clearing removes only the saved questions and answers (S3-BR-012).
 */
export function ClearQaHistory({ targetId, disabled, runClear }: HistoryActionControls) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Read-only here (render may run twice); the note is consumed in the effect below.
  const [cleared, setCleared] = useState(() => {
    const clearedAt = recentClears.get(targetId);
    return clearedAt !== undefined && Date.now() - clearedAt < ANNOUNCE_WINDOW_MS;
  });
  const announceOnMount = useRef(cleared);

  useLayoutEffect(() => {
    recentClears.delete(targetId);
    if (announceOnMount.current) {
      announceOnMount.current = false;
      trigger.current?.focus();
    }
    const dialogElement = dialog.current;
    return () => {
      // Activity hides pages without unmounting: start with the dialog closed when shown again.
      // The "cleared" status is kept, so a Strict Mode or Activity re-run does not drop it.
      inFlight.current = false;
      if (dialogElement?.open) dialogElement.close();
      setOpen(false);
      setPending(false);
      setError(null);
    };
  }, [targetId]);
  useEffect(() => {
    if (open) {
      dialog.current?.showModal();
      cancel.current?.focus();
    }
  }, [open]);

  const close = () => {
    if (inFlight.current) return;
    dialog.current?.close();
    setOpen(false);
    setError(null);
    trigger.current?.focus();
  };

  const confirm = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const done = await runClear(async (signal) => {
        await clearQaHistory(targetId, AbortSignal.any([signal, AbortSignal.timeout(30_000)]));
        // Recorded before runClear re-keys the panel, so the remounted button can announce it.
        recentClears.set(targetId, Date.now());
      });
      if (!done) {
        // Busy (a question is being answered) or this workspace is no longer active.
        setError("Wait for the current question to finish, then try again.");
        return;
      }
      dialog.current?.close();
      setOpen(false);
      setCleared(true);
      trigger.current?.focus();
    } catch (cause) {
      const code = cause instanceof ClearQaHistoryError ? cause.code : "FAILED";
      if (code === "AUTHENTICATION_REQUIRED") {
        router.replace(`/login?next=${encodeURIComponent(`/analysis-targets/${targetId}`)}`);
      } else if (code === "TARGET_NOT_FOUND") {
        // Deleted elsewhere: a full navigation discards the cached workspace, as Delete does.
        window.location.replace("/analysis-targets");
        return;
      }
      setError(
        cause instanceof ClearQaHistoryError
          ? cause.message
          : "We couldn't clear the Q&A history. Please try again.",
      );
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  return (
    <>
      <Button
        ref={trigger}
        type="button"
        variant="outline"
        disabled={disabled || pending}
        onClick={() => {
          setCleared(false);
          setOpen(true);
        }}
      >
        Clear Q&amp;A history
      </Button>
      {/* aria-live without role="status": the Q&A panel keeps its single status region. */}
      <p aria-live="polite" aria-atomic="true" className="sr-only">
        {cleared ? "Q&A history cleared." : ""}
      </p>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-lg border border-border bg-card p-6 text-card-foreground shadow-xl backdrop:bg-black/60"
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
      >
        <h2 id={titleId} className="text-xl font-semibold">
          Clear Q&amp;A history?
        </h2>
        <div id={descriptionId} className="my-4 space-y-2">
          <p>Remove every saved question and answer for this analysis? This cannot be undone.</p>
          <p className="text-sm text-muted-foreground">
            The analysis, its source, saved reviews and ingestion summary are kept. Questions you
            already asked still count toward your daily limit.
          </p>
        </div>
        {error && (
          <p role="alert" className="mb-4 text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <Button ref={cancel} type="button" variant="outline" disabled={pending} onClick={close}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={confirm}>
            {pending ? "Clearing…" : "Clear history"}
          </Button>
        </div>
        <p role="status" className="sr-only">
          {pending ? "Clearing Q&A history. Please wait." : ""}
        </p>
      </dialog>
    </>
  );
}
