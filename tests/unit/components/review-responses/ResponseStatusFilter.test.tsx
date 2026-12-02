import { fireEvent, render, screen } from "@testing-library/react";
import { ResponseStatusFilter } from "@/components/review-responses/ResponseStatusFilter";

describe("ResponseStatusFilter", () => {
  test("renders all five accessible filter options and reports controlled changes", () => {
    const onChange = jest.fn();
    render(<ResponseStatusFilter value="all" onChange={onChange} />);

    const select = screen.getByRole("combobox", { name: "Filter by response status" });
    expect(Array.from((select as HTMLSelectElement).options).map((option) => option.text)).toEqual([
      "All",
      "No response",
      "Draft",
      "Ready to Post",
      "Manually Posted",
    ]);
    fireEvent.change(select, { target: { value: "ready_to_post" } });
    expect(onChange).toHaveBeenCalledWith("ready_to_post");
    expect(select).toHaveValue("all");
  });

  test("clears a selected filter by choosing All and supports disabled state", () => {
    const onChange = jest.fn();
    const { rerender } = render(<ResponseStatusFilter value="draft" onChange={onChange} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Filter by response status" }), {
      target: { value: "all" },
    });
    expect(onChange).toHaveBeenCalledWith("all");

    rerender(<ResponseStatusFilter value="draft" onChange={onChange} disabled />);
    expect(screen.getByRole("combobox", { name: "Filter by response status" })).toBeDisabled();
  });

  test("associates distinct IDs and labels when multiple filters render together", () => {
    render(
      <>
        <ResponseStatusFilter value="all" onChange={jest.fn()} />
        <ResponseStatusFilter value="draft" onChange={jest.fn()} />
      </>,
    );

    const filters = screen.getAllByRole("combobox", { name: "Filter by response status" });
    const labels = screen.getAllByText("Filter by response status");
    const ids = filters.map((filter) => filter.id);

    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBeTruthy();
    expect(new Set(ids).size).toBe(2);
    expect(labels.map((label) => label.getAttribute("for"))).toEqual(ids);
    expect(filters[0]).toHaveAccessibleName("Filter by response status");
    expect(filters[1]).toHaveAccessibleName("Filter by response status");
  });
});
