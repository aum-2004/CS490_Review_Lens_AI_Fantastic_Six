import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  WorkspaceIngestionProvider,
  WorkspaceIngestionStatus,
  useWorkspaceIngestion,
} from "@/components/ingestion/WorkspaceIngestionState";
import type { IngestionSummary } from "@/services/ingestion/ingestion-state";

// S3-010: the provider adopts a new persisted run from the server instead of being remounted, so
// state outside the ingestion controls (review filters, a shown answer) survives a finished refresh.

const firstRun: IngestionSummary = {
  state: "succeeded",
  startedAt: "2026-11-20T12:00:00Z",
  finishedAt: "2026-11-20T12:01:00Z",
  savedCount: 3,
  skippedCount: 0,
  errorCode: null,
  identityBasis: "expected_place_id",
  providerBusinessName: null,
};
const refreshRunning: IngestionSummary = {
  ...firstRun,
  state: "processing",
  startedAt: "2026-11-27T09:00:00Z",
  finishedAt: null,
  savedCount: 0,
  identityBasis: null,
};
const refreshDone: IngestionSummary = {
  ...firstRun,
  startedAt: "2026-11-27T09:00:00Z",
  finishedAt: "2026-11-27T09:01:00Z",
  savedCount: 2,
};
const refreshFailed: IngestionSummary = {
  ...refreshRunning,
  state: "failed",
  finishedAt: "2026-11-27T09:01:00Z",
  errorCode: "NO_REVIEWS",
};

/** Stands in for a client component outside the ingestion controls (the review browser). */
function UnrelatedClientState() {
  const [draft, setDraft] = useState("");
  return (
    <input aria-label="Unrelated draft" value={draft} onChange={(e) => setDraft(e.target.value)} />
  );
}

function Controls() {
  const { summary, setSummary, pending, setPending } = useWorkspaceIngestion();
  return (
    <div>
      <p>
        Client state: {summary?.state ?? "none"} {summary?.savedCount ?? ""}
      </p>
      <p>Pending: {pending ? "yes" : "no"}</p>
      <button onClick={() => setSummary(refreshRunning)}>Start refresh</button>
      <button onClick={() => setPending(true)}>Set pending</button>
    </div>
  );
}

function workspace(initialSummary: IngestionSummary | null, identity = "user-a:target-a") {
  return (
    <WorkspaceIngestionProvider key={identity} initialSummary={initialSummary}>
      <div role="group" aria-label="Header">
        <WorkspaceIngestionStatus />
      </div>
      <Controls />
      <UnrelatedClientState />
    </WorkspaceIngestionProvider>
  );
}

function typeDraft(value: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "Unrelated draft" }), {
    target: { value },
  });
}

it("adopts a newer persisted run without remounting other client state", () => {
  const view = render(workspace(firstRun));
  typeDraft("min rating 4");
  fireEvent.click(screen.getByRole("button", { name: "Start refresh" }));
  expect(screen.getByText("Client state: processing 0")).toBeInTheDocument();

  // router.refresh() after the refresh finished: the server now reports the new run.
  view.rerender(workspace({ ...refreshDone }));

  expect(screen.getByText("Client state: succeeded 2")).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Header" })).toHaveTextContent("Ingested");
  expect(screen.getByRole("textbox", { name: "Unrelated draft" })).toHaveValue("min rating 4");
});

it("adopts a failed refresh as the latest run while keeping other client state", () => {
  const view = render(workspace(firstRun));
  typeDraft("kept");
  view.rerender(workspace({ ...refreshFailed }));
  expect(screen.getByText("Client state: failed 0")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Unrelated draft" })).toHaveValue("kept");
});

it("keeps newer client state when the server reports the same persisted run again", () => {
  const view = render(workspace(firstRun));
  fireEvent.click(screen.getByRole("button", { name: "Start refresh" }));
  // An unrelated router.refresh (for example after a rename) that raced the refresh start and
  // still reads the previous run must not roll the client back to "succeeded". Every RSC render
  // delivers a NEW summary object, so the guard compares the persisted run, not identity.
  view.rerender(workspace({ ...firstRun }));
  expect(screen.getByText("Client state: processing 0")).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Header" })).toHaveTextContent("Ingesting");
});

it("clears pending when a new persisted run arrives, as the previous remount did", () => {
  const view = render(workspace(firstRun));
  fireEvent.click(screen.getByRole("button", { name: "Set pending" }));
  expect(screen.getByRole("group", { name: "Header" })).toHaveTextContent("Updating ingestion…");
  act(() => view.rerender(workspace({ ...refreshDone })));
  expect(screen.getByText("Pending: no")).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Header" })).toHaveTextContent("Ingested");
});

it.each([
  ["target change", "user-a:target-b"],
  ["account change", "user-b:target-a"],
])("still starts from scratch on a %s", (_case, identity) => {
  const view = render(workspace(firstRun));
  typeDraft("target A only");
  fireEvent.click(screen.getByRole("button", { name: "Start refresh" }));
  view.rerender(workspace({ ...firstRun }, identity));
  expect(screen.getByText("Client state: succeeded 3")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Unrelated draft" })).toHaveValue("");
});

it("treats an unavailable status as its own persisted run", () => {
  const view = render(workspace(null));
  expect(screen.getByText("Client state: none")).toBeInTheDocument();
  view.rerender(workspace({ ...firstRun }));
  expect(screen.getByText("Client state: succeeded 3")).toBeInTheDocument();
  view.rerender(workspace(null));
  expect(screen.getByText("Client state: none")).toBeInTheDocument();
});
