import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  ResponseManager,
  type ResponseManagerProps,
} from "@/components/review-responses/ResponseManager";
import type { ReviewDisplay } from "@/components/reviews/ReviewList";

const reviews: ReviewDisplay[] = Array.from({ length: 1007 }, (_, index) => ({
  id: `review-${index}`,
  text: `Review text ${index}`,
  rating: 4,
  reviewerName: null,
  reviewDate: null,
}));
const props: ResponseManagerProps = {
  reviews,
  snapshot: {
    responses: [],
    loadState: "ready",
    pending: false,
    error: null,
    selectedReviewId: null,
    authenticationRequired: false,
  },
  onOpen: jest.fn(),
  onRetry: jest.fn(),
};
it("paginates beyond 1000 reviews and clamps when the visible dataset shrinks", () => {
  const view = render(<ResponseManager {...props} />);
  expect(screen.getByRole("button", { name: "Previous responses" })).toBeDisabled();
  expect(within(screen.getByRole("list")).getAllByRole("listitem")).toHaveLength(25);
  for (let page = 1; page < 41; page++)
    fireEvent.click(screen.getByRole("button", { name: "Next responses" }));
  expect(screen.getByText("Page 41 of 41")).toBeVisible();
  expect(screen.getByText("Review text 1006")).toBeVisible();
  expect(screen.getByRole("button", { name: "Next responses" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Previous responses" }));
  expect(screen.getByText("Page 40 of 41")).toBeVisible();
  view.rerender(<ResponseManager {...props} reviews={reviews.slice(0, 2)} />);
  expect(screen.getByText("Review text 0")).toBeVisible();
  expect(screen.queryByLabelText("Response Manager pages")).not.toBeInTheDocument();
});

it("preserves page after data/status updates and resets only for a changed filter", () => {
  const visible = reviews.slice(0, 80);
  const view = render(<ResponseManager {...props} matchingReviews={visible} filter="draft" />);
  fireEvent.click(screen.getByRole("button", { name: "Next responses" }));
  fireEvent.click(screen.getByRole("button", { name: "Next responses" }));
  expect(screen.getByText("Page 3 of 4")).toBeVisible();
  // A confirmed status change rebuilds the filtered array and can remove a matching review.
  view.rerender(
    <ResponseManager
      {...props}
      matchingReviews={visible.slice(1)}
      filter="draft"
      snapshot={{
        ...props.snapshot,
        responses: [
          {
            id: "response",
            analysisTargetId: "target",
            reviewId: visible[0].id,
            responseText: "Saved response",
            status: "ready_to_post",
            createdAt: "2026-12-02T00:00:00Z",
            updatedAt: "2026-12-02T01:00:00Z",
          },
        ],
      }}
    />,
  );
  expect(screen.getByText("Page 3 of 4")).toBeVisible();
  expect(screen.getByText("Review text 51")).toBeVisible();
  view.rerender(<ResponseManager {...props} matchingReviews={[...visible]} filter="draft" />);
  expect(screen.getByText("Page 3 of 4")).toBeVisible();
  view.rerender(
    <ResponseManager {...props} matchingReviews={[...visible]} filter="ready_to_post" />,
  );
  expect(screen.getByText("Page 1 of 4")).toBeVisible();
});

it("clamps to the last remaining page and does not resurrect an invalid page when rows return", () => {
  const visible = reviews.slice(0, 80);
  const view = render(<ResponseManager {...props} matchingReviews={visible} filter="draft" />);
  for (let page = 1; page < 4; page++)
    fireEvent.click(screen.getByRole("button", { name: "Next responses" }));
  view.rerender(
    <ResponseManager {...props} matchingReviews={visible.slice(0, 50)} filter="draft" />,
  );
  expect(screen.getByText("Page 2 of 2")).toBeVisible();
  view.rerender(<ResponseManager {...props} matchingReviews={visible} filter="draft" />);
  expect(screen.getByText("Page 2 of 4")).toBeVisible();
});

it("accepts G-006's controlled filtered list, toolbar and status control without owning their behavior", () => {
  const response = {
    id: "response",
    reviewId: reviews[0].id,
    analysisTargetId: "target",
    responseText: "User-written plain text <b>Thanks</b>",
    status: "ready_to_post" as const,
    createdAt: "2026-12-02T00:00:00Z",
    updatedAt: "2026-12-02T00:00:00Z",
  };
  const renderStatusControl = jest.fn(() => <button>Status control from G-006</button>);
  render(
    <ResponseManager
      {...props}
      matchingReviews={[reviews[0]]}
      snapshot={{ ...props.snapshot, responses: [response] }}
      toolbar={<p>Statistics and filters from G-006</p>}
      renderStatusControl={renderStatusControl}
    />,
  );
  expect(screen.getByText(response.responseText)).toBeVisible();
  expect(screen.getByText("User-reported status: ready to post")).toBeVisible();
  expect(screen.getByText("Statistics and filters from G-006")).toBeVisible();
  expect(renderStatusControl).toHaveBeenCalledWith(response);
  fireEvent.click(screen.getByRole("button", { name: "Open saved response" }));
  expect(props.onOpen).toHaveBeenCalledWith(reviews[0].id);
  expect(screen.queryByText("Review text 1")).not.toBeInTheDocument();
});

it("renders no matches and a retry callback without claiming absent responses", () => {
  const view = render(<ResponseManager {...props} matchingReviews={[]} />);
  expect(screen.getByText("No reviews match this response filter.")).toBeVisible();
  view.rerender(
    <ResponseManager
      {...props}
      snapshot={{ ...props.snapshot, loadState: "error", error: "Safe load error" }}
    />,
  );
  expect(screen.queryByText("No saved response")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry loading responses" }));
  expect(props.onRetry).toHaveBeenCalled();
});
