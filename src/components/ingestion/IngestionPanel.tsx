"use client";

import { useEffect, useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/shared/Spinner";
import { ErrorAlert } from "@/components/shared/ErrorAlert";
import { IngestionStatus } from "./IngestionStatus";
import { ingestionErrorMessage, type IngestionSummary } from "@/services/ingestion/ingestion-state";
import {
  reingestErrorMessage,
  type RetryClassification,
} from "@/services/ingestion/ingestion-reingest-state";
import { useLatestRequest } from "./useLatestRequest";

const POLL_INTERVAL_MS = 5000;
const MAX_AUTOMATIC_RETRIES = 2;

export function IngestionPanel({
  targetId,
  targetName,
  summary,
  onSummary,
  onPendingChange,
  unavailableReason,
  retryClassification,
  userId = "",
}: {
  targetId: string;
  targetName: string;
  summary: IngestionSummary | null;
  onSummary: (summary: IngestionSummary) => void;
  onPendingChange: (pending: boolean) => void;
  unavailableReason: string | null;
  /** S3-009: what "Try again" starts after a failed attempt (see classifyRetry). No default:
   * "unknown" must never fall back to the initial start. */
  retryClassification: RetryClassification;
  /** The verified account; with targetId it scopes late responses (S3-009). */
  userId?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pollFailed, setPollFailed] = useState(false);
  // S3-009: the same late-response guard as Refresh reviews, scoped to the account and target.
  const beginRequest = useLatestRequest(`${userId}:${targetId}`, (abandoned) => {
    if (!abandoned) return;
    setPending(false);
    onPendingChange(false);
  });
  const endpoint = `/api/analysis-targets/${encodeURIComponent(targetId)}/ingestion`;
  // S3-009: a failed run whose kind couldn't be read is neither restarted as a first collection
  // nor guessed as a refresh. "Check again" reloads this page's server data, which re-runs both
  // lookups and passes the new classification down. It sends no client request, so there is no
  // late response that could act on a page the user has left.
  const retryUnknown = summary?.state === "failed" && retryClassification === "unknown";
  const held =
    summary?.errorCode === "SUBMISSION_UNCERTAIN" || summary?.errorCode === "RESULT_WINDOW_EXPIRED";
  const [checking, startChecking] = useTransition();
  const unknownId = useId();

  useEffect(() => {
    if (summary?.state !== "processing" || pollFailed) return;
    let active = true;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(`${endpoint}/refresh`, { method: "POST" });
        if (!active) return;
        if (response.status === 401) {
          router.replace(`/login?next=${encodeURIComponent(`/analysis-targets/${targetId}`)}`);
          return;
        }
        const result = await response.json();
        if (!response.ok || result.success !== true || !isSummary(result.data))
          throw new Error(ingestionErrorMessage(result.error?.code));
        if (!active) return;
        onSummary(result.data);
        failures = 0;
        setError(null);
        if (result.data.state !== "processing") router.refresh();
        else timer = setTimeout(poll, POLL_INTERVAL_MS);
      } catch (error) {
        if (active) {
          setError(
            error instanceof Error && responseErrorMessages.has(error.message)
              ? error.message
              : "We couldn't refresh the ingestion status. Please try again.",
          );
          failures++;
          if (failures <= MAX_AUTOMATIC_RETRIES) {
            timer = setTimeout(poll, POLL_INTERVAL_MS * 2 ** failures);
          } else setPollFailed(true);
        }
      }
    }
    timer = setTimeout(poll, POLL_INTERVAL_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [summary?.state, pollFailed, endpoint, targetId, onSummary, router]);

  async function performAction() {
    if (retryUnknown) return;
    const request = beginRequest();
    if (!request) return;
    setPending(true);
    onPendingChange(true);
    setError(null);
    const refreshing = !summary || summary.state === "processing";
    // S3-009: retrying a failed refresh starts a new refresh. The create path would only return
    // the earlier successful attempt without collecting anything.
    const retryRefresh =
      !refreshing && summary.state === "failed" && retryClassification === "refresh";
    try {
      const response = await fetch(
        retryRefresh
          ? `${endpoint}/reingest`
          : refreshing
            ? summary
              ? `${endpoint}/refresh`
              : endpoint
            : endpoint,
        { method: refreshing && !summary ? "GET" : "POST", signal: request.signal },
      );
      // A stale response (left, hidden, or another account/target) must not act on this page.
      if (!request.current()) return;
      if (response.status === 401) {
        router.replace(`/login?next=${encodeURIComponent(`/analysis-targets/${targetId}`)}`);
        return;
      }
      if (response.status === 404) {
        setError("This target isn't available to your account. Go back to My Targets.");
        return;
      }
      const result = await response.json();
      if (!request.current()) return;
      if (!response.ok || result.success !== true || !isSummary(result.data)) {
        // Same messages as before for every existing code, plus the S3-009 refresh codes.
        setError(reingestErrorMessage(result.error?.code));
        // A refresh started elsewhere (another tab): load it so this panel shows and polls it.
        if (result.error?.code === "REINGEST_IN_PROGRESS") router.refresh();
        return;
      }
      onSummary(result.data);
      setPollFailed(false);
      if (result.data.state !== "processing") router.refresh();
    } catch {
      // An abort after leaving (AbortError) is not a failure: no banner for a stale request.
      if (!request.current()) return;
      setError("We couldn't reach ReviewLens. Please try again.");
    } finally {
      // A stale request never clears a newer request's pending state (cleanup already did).
      if (request.release()) {
        setPending(false);
        onPendingChange(false);
      }
    }
  }

  const processing = summary?.state === "processing";
  const recovering = !summary || (processing && pollFailed);
  return (
    <Card id="ingestion" className="space-y-4" aria-label="Target ingestion">
      <h2 className="text-xl font-semibold">Ingestion</h2>
      <p className="max-w-prose break-words text-sm text-muted-foreground">
        Active target: <span className="font-medium text-foreground">{targetName}</span> · Google
        Maps
      </p>
      {pending ? (
        <p role="status">{recovering ? "Loading ingestion status…" : "Starting ingestion..."}</p>
      ) : (
        <div role="status" aria-atomic="true">
          <IngestionStatus state={summary?.state ?? null} skippedCount={summary?.skippedCount} />
        </div>
      )}
      {processing ? (
        <p role="status" className="max-w-prose break-words">
          Collecting reviews for {targetName} from Google Maps…
        </p>
      ) : (
        <p className="max-w-prose break-words text-muted-foreground">
          Collect reviews for {targetName} from the saved Google Maps source.
        </p>
      )}
      {summary?.state === "succeeded" && !pending && (
        <p role="status" className="max-w-prose">
          Last completed run: {summary.savedCount} reviews saved.{" "}
          {summary.skippedCount > 0
            ? `${summary.skippedCount} unusable records were skipped.`
            : "0 records were skipped."}
        </p>
      )}
      {/* S3-010: saved_count counts only new rows (S3-011), so a refresh that returned reviews
          already collected can save 0 while the current dataset still holds all of them. */}
      {summary?.state === "succeeded" && !pending && (
        <p className="max-w-prose text-sm text-muted-foreground">
          Only reviews new to this target&apos;s dataset count as saved. Reviews already collected
          are kept and not counted again.
        </p>
      )}
      {summary?.state === "succeeded" && summary.skippedCount > 0 && !pending && (
        <p className="max-w-prose text-sm text-muted-foreground">
          Ingestion partially succeeded for {targetName}. Only saved reviews are included in this
          target&apos;s dataset.
        </p>
      )}
      {summary?.state === "failed" && !pending && (
        <ErrorAlert message={ingestionErrorMessage(summary.errorCode)} />
      )}
      {summary?.state === "succeeded" &&
        summary.identityBasis === "provider_resolved" &&
        !pending && (
          <p className="max-w-prose break-words text-sm text-muted-foreground">
            The review service identified this business as {summary.providerBusinessName}. This
            identity has not been independently matched to the saved link.
          </p>
        )}
      {!summary && !error && (
        <ErrorAlert message="We couldn't load the ingestion status. Try again before starting collection." />
      )}
      {error && <ErrorAlert message={error} />}
      <Button
        onClick={performAction}
        aria-describedby={retryUnknown && !held ? unknownId : undefined}
        disabled={
          retryUnknown ||
          pending ||
          summary?.state === "succeeded" ||
          summary?.errorCode === "RESULT_WINDOW_EXPIRED" ||
          summary?.errorCode === "SUBMISSION_UNCERTAIN" ||
          (!recovering && (processing || !!unavailableReason))
        }
        className="min-w-48"
      >
        {pending && <Spinner />}
        {pending
          ? recovering
            ? "Loading…"
            : "Starting ingestion..."
          : summary?.state === "succeeded"
            ? "Ingestion complete"
            : recovering || summary?.state === "failed"
              ? "Try again"
              : "Start ingestion"}
      </Button>
      {summary?.state === "succeeded" && (
        <p className="max-w-prose text-sm text-muted-foreground">
          {unavailableReason
            ? "Reviews have been collected for this target. Fetching another batch of reviews is unavailable right now; the reason is shown below."
            : "Reviews have been collected for this target. To fetch another batch of reviews, use Refresh reviews. Reviews not yet in this dataset are added, and reviews already collected are kept."}
        </p>
      )}
      {retryUnknown && !held && !pending && (
        <div className="space-y-2">
          <p id={unknownId} role="status" className="max-w-prose text-sm">
            We couldn&apos;t confirm whether the run that failed was a refresh or a first
            collection, so Try again is paused to avoid starting the wrong one. Any saved reviews
            are unchanged.
          </p>
          <Button
            variant="outline"
            onClick={() => startChecking(() => router.refresh())}
            disabled={checking}
          >
            {checking && <Spinner />}
            {checking ? "Checking…" : "Check again"}
          </Button>
        </div>
      )}
      {summary?.state === "failed" && retryClassification === "refresh" && !pending && (
        <p className="max-w-prose text-sm text-muted-foreground">
          This was a refresh of reviews already collected for this target. They are unchanged and
          still available.
          {summary.errorCode === "SUBMISSION_UNCERTAIN" ||
          summary.errorCode === "RESULT_WINDOW_EXPIRED"
            ? ""
            : " Try again starts a new refresh."}
        </p>
      )}
      {unavailableReason && (
        <p className="max-w-prose text-sm text-muted-foreground">{unavailableReason}</p>
      )}
      {summary?.startedAt && (
        <p className="text-sm text-muted-foreground">
          Last started:{" "}
          <time dateTime={summary.startedAt}>
            {summary.startedAt.replace("T", " ").replace("Z", " UTC")}
          </time>
        </p>
      )}
      {summary?.finishedAt && (
        <p className="text-sm text-muted-foreground">
          Finished:{" "}
          <time dateTime={summary.finishedAt}>
            {summary.finishedAt.replace("T", " ").replace("Z", " UTC")}
          </time>
        </p>
      )}
    </Card>
  );
}

function isSummary(value: unknown): value is IngestionSummary {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    ["not_ingested", "processing", "succeeded", "failed"].includes(String(row.state)) &&
    typeof row.savedCount === "number" &&
    typeof row.skippedCount === "number" &&
    (row.identityBasis === null ||
      row.identityBasis === "expected_place_id" ||
      row.identityBasis === "provider_resolved") &&
    (row.providerBusinessName === null || typeof row.providerBusinessName === "string") &&
    (row.identityBasis !== "provider_resolved" ||
      (typeof row.providerBusinessName === "string" && row.providerBusinessName.trim().length > 0))
  );
}
const responseErrorMessages = new Set(
  [
    "PROVIDER_TIMEOUT",
    "PROVIDER_QUOTA",
    "PROVIDER_UNAVAILABLE",
    "INGESTION_FAILED",
    "RESULT_LOOKUP_UNAVAILABLE",
    "INGESTION_RESULT_LIMIT",
  ].map(ingestionErrorMessage),
);
