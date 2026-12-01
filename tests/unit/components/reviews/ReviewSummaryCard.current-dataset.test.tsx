import { render, screen } from "@testing-library/react";

import { ReviewSummaryCard } from "@/components/reviews/ReviewSummaryCard";
import type { ReviewSummary } from "@/services/reviews/review-summary";

// S3-010 (S3-BR-015, S3-BR-019): the summary names the current dataset and what the last
// successful collection added. The metrics themselves come from the persisted rows.

function summary(overrides: Partial<ReviewSummary> = {}): ReviewSummary {
  return {
    targetId: "target-a",
    reviewCount: 105,
    averageRating: 4.2,
    ingestionStatus: "succeeded",
    skippedCount: 0,
    ...overrides,
  };
}
function card() {
  return screen.getByRole("region", { name: "Review summary" });
}

it("states the current-dataset definition and the last collection's new reviews", () => {
  render(
    <ReviewSummaryCard
      summary={summary()}
      targetName="Bakery"
      lastSuccessfulCollection={{ finishedAt: "2026-11-27T09:01:00Z", savedCount: 5 }}
    />,
  );
  expect(screen.getByText("105")).toBeInTheDocument();
  expect(card()).toHaveTextContent(
    "These figures cover the current dataset. It is the deduplicated union of every review collected for Bakery so far.",
  );
  expect(card()).toHaveTextContent(
    "The last successful collection (2026-11-27 09:01:00 UTC) added 5 reviews new to this dataset.",
  );
  expect(card().querySelector("time")).toHaveAttribute("datetime", "2026-11-27T09:01:00Z");
  expect(card()).not.toHaveTextContent("A refresh is running");
  expect(card()).not.toHaveTextContent("didn't finish");
});

it("handles one or zero new reviews and a missing finish time", () => {
  const view = render(
    <ReviewSummaryCard
      summary={summary()}
      targetName="Bakery"
      lastSuccessfulCollection={{ finishedAt: "2026-11-27T09:01:00Z", savedCount: 1 }}
    />,
  );
  expect(card()).toHaveTextContent("added 1 review new to this dataset.");
  view.rerender(
    <ReviewSummaryCard
      summary={summary()}
      targetName="Bakery"
      lastSuccessfulCollection={{ finishedAt: null, savedCount: 0 }}
    />,
  );
  expect(card()).toHaveTextContent(
    "The last successful collection added 0 reviews new to this dataset.",
  );
  expect(card().querySelector("time")).toBeNull();
});

it.each([
  [
    "processing",
    "A refresh is running. These figures stay on the current dataset until it finishes successfully.",
  ],
  ["failed", "The last refresh didn't finish, so the current dataset is unchanged."],
] as const)("explains that a %s refresh leaves the dataset as shown", (status, copy) => {
  render(
    <ReviewSummaryCard
      summary={summary({ ingestionStatus: status })}
      targetName="Bakery"
      lastSuccessfulCollection={{ finishedAt: "2026-11-20T12:01:00Z", savedCount: 30 }}
    />,
  );
  expect(card()).toHaveTextContent(copy);
});

it.each([null, undefined])(
  "omits the collection details when there is no known successful collection (%s)",
  (lastSuccessfulCollection) => {
    render(
      <ReviewSummaryCard
        summary={summary({ ingestionStatus: "failed" })}
        targetName="Bakery"
        lastSuccessfulCollection={lastSuccessfulCollection}
      />,
    );
    expect(card()).toHaveTextContent("These figures cover the current dataset.");
    expect(card()).not.toHaveTextContent("The last successful collection");
    // Without a known baseline a failure may be a first collection: don't call it a refresh.
    expect(card()).not.toHaveTextContent("The last refresh didn't finish");
  },
);
