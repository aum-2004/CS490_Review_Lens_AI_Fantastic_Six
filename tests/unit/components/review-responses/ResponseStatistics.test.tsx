import { render, screen } from "@testing-library/react";
import { ResponseStatistics } from "@/components/review-responses/ResponseStatistics";

describe("ResponseStatistics", () => {
  test("renders the supplied complete-dataset counts and explains user-reported posting", () => {
    render(
      <ResponseStatistics
        counts={{ total: 10, none: 2, draft: 3, readyToPost: 4, manuallyPosted: 1 }}
      />,
    );

    expect(screen.getByRole("region", { name: "Response statistics" })).toBeInTheDocument();
    expect(screen.getByText("Total reviews").nextElementSibling).toHaveTextContent("10");
    expect(screen.getByText("No response").nextElementSibling).toHaveTextContent("2");
    expect(screen.getByText("Draft").nextElementSibling).toHaveTextContent("3");
    expect(screen.getByText("Ready to Post").nextElementSibling).toHaveTextContent("4");
    expect(screen.getByText("Manually Posted").nextElementSibling).toHaveTextContent("1");
    expect(screen.getByText(/user-reported and is not verified externally/i)).toBeInTheDocument();
    expect(screen.getByText(/does not publish responses to Google/i)).toBeInTheDocument();
  });

  test("announces changed counts in one concise, polite live region", () => {
    const { rerender } = render(
      <ResponseStatistics
        counts={{ total: 10, none: 2, draft: 3, readyToPost: 4, manuallyPosted: 1 }}
      />,
    );
    const liveRegions = document.querySelectorAll('[aria-live="polite"]');
    expect(liveRegions).toHaveLength(1);
    expect(liveRegions[0]).toHaveAttribute("aria-atomic", "true");
    expect(liveRegions[0]).toHaveTextContent(
      "Response counts: 10 total reviews, 2 with no response, 3 drafts, 4 ready to post, and 1 manually posted.",
    );

    rerender(
      <ResponseStatistics
        counts={{ total: 10, none: 1, draft: 3, readyToPost: 5, manuallyPosted: 1 }}
      />,
    );
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
    expect(liveRegions[0]).toHaveTextContent("1 with no response, 3 drafts, 5 ready to post");
  });
});
