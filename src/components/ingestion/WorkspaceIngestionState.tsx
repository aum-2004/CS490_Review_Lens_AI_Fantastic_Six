"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { IngestionSummary } from "@/services/ingestion/ingestion-state";
import { IngestionStatus } from "./IngestionStatus";

type WorkspaceState = {
  summary: IngestionSummary | null;
  setSummary: (summary: IngestionSummary) => void;
  pending: boolean;
  setPending: (pending: boolean) => void;
};

const WorkspaceIngestionContext = createContext<WorkspaceState | null>(null);

/** The verified workspace keys this provider by account and target. */
export function WorkspaceIngestionProvider({
  initialSummary,
  children,
}: {
  initialSummary: IngestionSummary | null;
  children: ReactNode;
}) {
  const [summary, setSummary] = useState(initialSummary);
  const [pending, setPending] = useState(false);
  // S3-010: when the server reports a different persisted run (router.refresh after a collection
  // or refresh finishes), adopt it here instead of remounting the workspace. The review browser's
  // filters and a shown Q&A answer then survive while the current dataset updates around them.
  // Only a change of persisted run (state + finish time, the previous key) is adopted: a re-render
  // that reports the same run keeps newer client state, such as a refresh that just started.
  const persistedRun = `${initialSummary?.state}:${initialSummary?.finishedAt}`;
  const [adoptedRun, setAdoptedRun] = useState(persistedRun);
  if (adoptedRun !== persistedRun) {
    setAdoptedRun(persistedRun);
    setSummary(initialSummary);
    setPending(false);
  }
  return (
    <WorkspaceIngestionContext.Provider value={{ summary, setSummary, pending, setPending }}>
      {children}
    </WorkspaceIngestionContext.Provider>
  );
}

export function useWorkspaceIngestion() {
  const state = useContext(WorkspaceIngestionContext);
  if (!state) throw new Error("Workspace ingestion controls require their state provider.");
  return state;
}

/**
 * The header observes the same confirmed state as the collection panel. It describes the target:
 * after a failed refresh the last known-good dataset is still current (S3-012), so `datasetRetained`
 * (the server's retry classification is "refresh") labels it "Refresh failed", not "Failed".
 */
export function WorkspaceIngestionStatus({
  datasetRetained = false,
}: {
  datasetRetained?: boolean;
}) {
  const state = useWorkspaceIngestion();
  if (state.pending) return <span role="status">Updating ingestion…</span>;
  return (
    <IngestionStatus
      state={state.summary?.state ?? null}
      skippedCount={state.summary?.skippedCount}
      datasetRetained={datasetRetained}
    />
  );
}
