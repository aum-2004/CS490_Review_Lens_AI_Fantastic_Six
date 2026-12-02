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
it("paginates beyond 1000 reviews and resets/clamps when the visible dataset changes", () => {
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
