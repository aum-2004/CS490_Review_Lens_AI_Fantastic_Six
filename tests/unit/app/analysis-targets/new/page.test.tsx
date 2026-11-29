import { render, screen, within } from "@testing-library/react";

import {
  NewAnalysisTargetLoading,
  ProtectedNewAnalysisTargetPage,
} from "@/app/analysis-targets/new/page-content";
import NewAnalysisTargetPage from "@/app/analysis-targets/new/page";
import { requirePageUser } from "@/services/auth/access-control";
import { AppShell } from "@/components/shared/AppShell";

jest.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock("@/services/analysis-targets/list-analysis-targets", () => ({
  listAnalysisTargets: jest.fn().mockResolvedValue([]),
}));

jest.mock("@/services/auth/access-control", () => ({ requirePageUser: jest.fn() }));
jest.mock("@/app/login/actions", () => ({ signOut: jest.fn() }));

jest.mock("next/navigation", () => ({
  usePathname: () => "/analysis-targets/new",
  useRouter: () => ({ push: jest.fn() }),
}));

describe("NewAnalysisTargetPage", () => {
  beforeEach(() => {
    jest.mocked(requirePageUser).mockReset();
    jest
      .mocked(requirePageUser)
      .mockResolvedValue({ id: "verified-user-a", email: "a@example.com" });
  });

  it("wires the Next.js page entry point to the protected page and loading fallback", () => {
    const page = NewAnalysisTargetPage();

    expect(page.type).toBe(Symbol.for("react.suspense"));
    expect(page.props.children.type).toBe(ProtectedNewAnalysisTargetPage);
    expect(page.props.fallback.type).toBe(NewAnalysisTargetLoading);
  });

  it("requires a verified page user with the safe return destination", async () => {
    const page = await ProtectedNewAnalysisTargetPage();
    expect(page.props.userId).toBe("verified-user-a");
    render(await AppShell(page.props));

    expect(requirePageUser).toHaveBeenCalledWith("/analysis-targets/new");

    expect(
      screen.getByRole("heading", { level: 1, name: "Create a new target" }),
    ).toBeInTheDocument();
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(breadcrumb).getByRole("link", { name: "My Targets" })).toHaveAttribute(
      "href",
      "/analysis-targets",
    );
    expect(within(breadcrumb).getByText("New Target")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New Target" })).toHaveAttribute(
      "href",
      "/analysis-targets/new",
    );
    expect(screen.getByRole("button", { name: /a@example\.com/i })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Target information" }),
    ).toBeInTheDocument();
  });

  it("does not render the form when the page guard redirects", async () => {
    jest.mocked(requirePageUser).mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(ProtectedNewAnalysisTargetPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(requirePageUser).toHaveBeenCalledWith("/analysis-targets/new");
  });

  it("uses the shared Skeleton primitive for the accessible loading fallback", () => {
    render(<NewAnalysisTargetLoading />);

    expect(screen.getByRole("main", { name: "Loading target form" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading target form…");
    expect(document.querySelectorAll('[aria-hidden="true"]')).toHaveLength(3);
  });
});
