import { render, screen, within } from "@testing-library/react";
import { SupportingReviews } from "@/components/reviews/SupportingReviews";
import type { Citation } from "@/lib/qa/citations";

const citations: Citation[] = Array.from({ length: 6 }, (_, index) => ({
  number: index + 1,
  label: `[${index + 1}]`,
  review: {
    id: `review-${index + 1}`,
    analysisTargetId: "target-a",
    rating: (index % 5) + 1,
    text: `Persisted supporting review ${index + 1}.`,
    reviewDate: index === 4 ? null : "2026-10-01T12:00:00Z",
  },
}));

it("renders nothing when there are no cited reviews", () => {
  const { container } = render(<SupportingReviews citations={[]} />);
  expect(container).toBeEmptyDOMElement();
});

it("shows every cited review without an expander when the set fits inline", () => {
  const { container } = render(<SupportingReviews citations={citations.slice(0, 3)} />);
  expect(within(screen.getByRole("list")).getAllByRole("listitem")).toHaveLength(3);
  expect(container.querySelector("details")).toBeNull();
  expect(screen.getByText(/not the complete saved review dataset/)).toBeInTheDocument();
});

it("shows the entire cited set once without an expander, preserving numbering, text and metadata", () => {
  const { container } = render(<SupportingReviews citations={citations} />);
  const all = screen.getByRole("list", { name: "Supporting Reviews" });
  expect(screen.getAllByRole("list")).toHaveLength(1);
  expect(container.querySelector("details")).toBeNull();
  expect(screen.queryByText(/View all .* supporting reviews/)).not.toBeInTheDocument();
  const items = within(all).getAllByRole("listitem");
  expect(items).toHaveLength(6);
  citations.forEach((citation, index) => {
    expect(items[index]).toHaveTextContent(citation.label);
    expect(items[index]).toHaveTextContent(citation.review!.text);
    expect(items[index]).toHaveTextContent(`${citation.review!.rating} out of 5`);
    expect(items[index].querySelector("time")?.getAttribute("datetime") ?? null).toBe(
      citation.review!.reviewDate,
    );
  });
});

it("retains unavailable citation slots without inventing review text or dates", () => {
  render(
    <SupportingReviews
      citations={citations.map((citation, index) =>
        index === 3 ? { ...citation, review: null } : citation,
      )}
    />,
  );
  const item = within(screen.getByRole("list", { name: "Supporting Reviews" })).getAllByRole(
    "listitem",
  )[3];
  expect(item).toHaveTextContent("[4] Review not available");
  expect(item).not.toHaveTextContent("Persisted supporting review 4.");
  expect(item.querySelector("time")).toBeNull();
});

it("renders review text as inert text and preserves safe line-break formatting", () => {
  const attack = '<img src=x onerror="window.__s3014=1"><script>alert(1)</script>';
  const { container } = render(
    <SupportingReviews
      citations={citations.map((citation, index) =>
        index === 5
          ? { ...citation, review: { ...citation.review!, text: `First<br>Second ${attack}` } }
          : citation,
      )}
    />,
  );
  const all = screen.getByRole("list", { name: "Supporting Reviews" });
  expect(all).toHaveTextContent(attack);
  expect(all.textContent).toContain("First\nSecond");
  expect(container.querySelector("img, script, br")).toBeNull();
});
