import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ResponseStatusControl } from "@/components/review-responses/ResponseStatusControl";
import type { ResponseStatus } from "@/types/review-response";

const statuses: ResponseStatus[] = ["draft", "ready_to_post", "manually_posted"];

describe("ResponseStatusControl", () => {
  test.each(
    statuses.flatMap((from) =>
      statuses.filter((to) => to !== from).map((to) => [from, to] as const),
    ),
  )("allows the valid transition from %s to %s", async (from, to) => {
    const onChange = jest.fn<Promise<void>, [ResponseStatus]>().mockResolvedValue(undefined);
    render(<ResponseStatusControl status={from} pending={false} onChange={onChange} />);
    const select = screen.getByRole("combobox", { name: "Response status" });

    expect(Array.from((select as HTMLSelectElement).options).map((option) => option.value)).toEqual(
      statuses,
    );
    fireEvent.change(select, { target: { value: to } });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(to));
    expect(select).toHaveValue(from);
  });

  test("ignores an unchanged status and disables the control while pending", () => {
    const onChange = jest.fn<Promise<void>, [ResponseStatus]>().mockResolvedValue(undefined);
    const { rerender } = render(
      <ResponseStatusControl status="draft" pending={false} onChange={onChange} />,
    );
    const select = screen.getByRole("combobox", { name: "Response status" });
    fireEvent.change(select, { target: { value: "draft" } });
    expect(onChange).not.toHaveBeenCalled();

    rerender(<ResponseStatusControl status="draft" pending onChange={onChange} />);
    expect(select).toBeDisabled();
    fireEvent.change(select, { target: { value: "ready_to_post" } });
    expect(onChange).not.toHaveBeenCalled();
  });

  test("blocks rapid duplicate events before the parent pending prop updates", async () => {
    let resolveMutation: (() => void) | undefined;
    const onChange = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveMutation = resolve;
        }),
    );
    render(<ResponseStatusControl status="draft" pending={false} onChange={onChange} />);
    const select = screen.getByRole("combobox", { name: "Response status" });

    fireEvent.change(select, { target: { value: "ready_to_post" } });
    fireEvent.change(select, { target: { value: "manually_posted" } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("ready_to_post");

    resolveMutation?.();
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  });

  test("keeps the persisted status visible until the controller confirms the deferred update", async () => {
    let resolveMutation: (() => void) | undefined;
    const onChange = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveMutation = resolve;
        }),
    );
    const { rerender } = render(
      <ResponseStatusControl status="draft" pending={false} onChange={onChange} />,
    );
    const select = screen.getByRole("combobox", { name: "Response status" });

    fireEvent.change(select, { target: { value: "ready_to_post" } });
    expect(onChange).toHaveBeenCalledWith("ready_to_post");
    expect(select).toHaveValue("draft");

    rerender(<ResponseStatusControl status="draft" pending onChange={onChange} />);
    expect(select).toHaveValue("draft");
    const pendingMessage = screen.getByText("Updating response status…");
    expect(pendingMessage).toBeInTheDocument();
    expect(select).toHaveAccessibleDescription(/Updating response status/);
    expect(select.parentElement).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(select).toBeDisabled();

    resolveMutation?.();
    rerender(<ResponseStatusControl status="draft" pending={false} onChange={onChange} />);
    await waitFor(() =>
      expect(screen.queryByText("Updating response status…")).not.toBeInTheDocument(),
    );
    expect(select).toHaveAccessibleDescription(/user-reported and is not verified externally/i);
    expect(select.parentElement).toHaveAttribute("aria-busy", "false");
    rerender(<ResponseStatusControl status="ready_to_post" pending={false} onChange={onChange} />);
    expect(select).toHaveValue("ready_to_post");
  });

  test("catches rejected callbacks, keeps the persisted prop, and permits recovery", async () => {
    const onChange = jest
      .fn<Promise<void>, [ResponseStatus]>()
      .mockRejectedValueOnce(new Error("synthetic failure"))
      .mockResolvedValueOnce(undefined);
    render(<ResponseStatusControl status="draft" pending={false} onChange={onChange} />);
    const select = screen.getByRole("combobox", { name: "Response status" });

    fireEvent.change(select, { target: { value: "ready_to_post" } });
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(select).toHaveValue("draft");

    fireEvent.change(select, { target: { value: "manually_posted" } });
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect(select).toHaveValue("draft");
  });

  test("displays server-confirmed prop updates and explains the reported status", () => {
    const onChange = jest.fn<Promise<void>, [ResponseStatus]>().mockResolvedValue(undefined);
    const { rerender } = render(
      <ResponseStatusControl status="draft" pending={false} onChange={onChange} />,
    );
    const select = screen.getByRole("combobox", { name: "Response status" });
    expect(select).toHaveValue("draft");
    rerender(
      <ResponseStatusControl status="manually_posted" pending={false} onChange={onChange} />,
    );
    expect(select).toHaveValue("manually_posted");
    expect(screen.getByText(/user-reported and is not verified externally/i)).toBeInTheDocument();
    expect(screen.getByText(/does not publish responses to Google/i)).toBeInTheDocument();
  });
});
