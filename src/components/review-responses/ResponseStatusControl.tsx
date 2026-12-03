"use client";

// AI-assisted: see ai-transcripts/2026-12-02_bansipatel_S3-G-006_codex.md.
import { useId, useRef } from "react";
import { Spinner } from "@/components/shared/Spinner";
import type { ResponseStatus } from "@/types/review-response";

const STATUS_OPTIONS: { value: ResponseStatus; label: string }[] = [
  { value: "draft", label: "Draft" },
  { value: "ready_to_post", label: "Ready to Post" },
  { value: "manually_posted", label: "Manually Posted" },
];

export type ResponseStatusControlProps = {
  status: ResponseStatus;
  pending: boolean;
  onChange: (status: ResponseStatus) => Promise<void>;
};

export function ResponseStatusControl({ status, pending, onChange }: ResponseStatusControlProps) {
  const controlId = useId();
  const helpId = `${controlId}-help`;
  const pendingId = `${controlId}-pending`;
  const mutationPending = useRef(false);

  async function changeStatus(nextStatus: ResponseStatus) {
    if (nextStatus === status || pending || mutationPending.current) return;

    // Set synchronously so rapid change events cannot start duplicate mutations before rerender.
    mutationPending.current = true;
    try {
      await onChange(nextStatus);
    } catch {
      // The controller owns error presentation; keep the persisted prop as the displayed status.
    } finally {
      mutationPending.current = false;
    }
  }

  return (
    <div aria-busy={pending} className="grid gap-1">
      <label className="text-sm font-medium" htmlFor={controlId}>
        Response status
      </label>
      <select
        id={controlId}
        value={status}
        disabled={pending}
        aria-describedby={pending ? `${helpId} ${pendingId}` : helpId}
        onChange={(event) => void changeStatus(event.target.value as ResponseStatus)}
        className="flex h-10 w-full min-w-0 rounded-lg border border-input bg-card px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
      >
        {STATUS_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <span className="text-xs font-normal text-muted-foreground">
        <span id={helpId}>
          Manually Posted is user-reported and is not verified externally. ReviewLens does not
          publish responses to Google.
        </span>
      </span>
      {pending && (
        <span id={pendingId} className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          Updating response status…
        </span>
      )}
    </div>
  );
}
