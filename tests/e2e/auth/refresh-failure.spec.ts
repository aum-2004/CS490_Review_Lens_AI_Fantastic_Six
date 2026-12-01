import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

// S3-012: a failed refresh keeps the last known-good dataset current and usable in the real
// workspace (server render, supabase-js, review store, export route), and the failure state clears
// once a later refresh succeeds.
//
// This suite's app runs with INGESTION_ENABLED=false and the fixture does not stub the review
// provider, so no browser scenario can click a real refresh or retry. The fixture owner below starts
// with a persisted failed refresh; /fixture/refresh-failure/retry-succeeded applies what a
// successful retry persists (a succeeded refresh attempt plus one merged review). The click paths
// are covered by tests/unit/app/analysis-targets/workspace-refresh-failure.test.tsx.

const workspacePath = "/analysis-targets/f1200000-0000-4000-8000-000000000001";
const fixture = "http://127.0.0.1:54329/fixture/refresh-failure";

async function login(page: Page) {
  await page.goto(`/login?next=${encodeURIComponent(workspacePath)}`);
  await page.getByLabel("Email *").fill("refresh-failure-fixture@example.com");
  await page.getByLabel("Password *").fill("dummy-password");
  await page
    .getByRole("form", { name: "Sign in" })
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(page).toHaveURL(workspacePath);
}
async function reset(request: APIRequestContext) {
  expect((await request.get(`${fixture}/reset`)).ok()).toBe(true);
}

test.beforeEach(async ({ request }) => reset(request));
test.afterAll(async ({ request }) => reset(request));

test("a failed refresh keeps the known-good reviews visible, then a successful retry clears the failure", async ({
  page,
  request,
}) => {
  await login(page);
  const header = page.getByText("Google Maps", { exact: true }).locator("..");
  const summary = page.getByRole("region", { name: "Review summary" });
  const refreshCard = page.getByRole("region", { name: "Refresh reviews" });
  const panel = page.getByRole("region", { name: "Target ingestion" });
  const saved = page.getByRole("list", { name: "Saved reviews" });

  // The failure is explained at target level without calling the analysis "Failed".
  await expect(header).toContainText("Refresh failed");
  await expect(summary).toContainText("Refresh failed");
  await expect(summary).toContainText(
    "The last refresh didn't finish, so the current dataset is unchanged.",
  );
  await expect(refreshCard.getByRole("alert")).toContainText(
    "The last refresh didn't finish. No usable reviews were found for this source, so nothing was saved. Your previously collected reviews are unchanged.",
  );
  await expect(panel).toContainText(
    "This was a refresh of reviews already collected for this target. They are unchanged and still available.",
  );
  await expect(panel.getByText("Failed", { exact: true })).toBeVisible();

  // The known-good dataset is still the current one: list, count, summary, and filters.
  for (const text of [
    "Known good sourdough review",
    "Known good espresso review",
    "Known good long queue review",
  ])
    await expect(saved).toContainText(text);
  await expect(refreshCard).toContainText("Current dataset: 3 reviews.");
  await expect(summary).toContainText("3.7 / 5");
  const filters = page.getByRole("form", { name: "Review filters" });
  await filters.getByLabel("Minimum rating").fill("4");
  await filters.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("2 matching reviews")).toBeVisible();
  await expect(saved).not.toContainText("Known good long queue review");
  await filters.getByRole("button", { name: "Clear all" }).click();

  // The export reads the same known-good rows.
  const exportLink = page.getByRole("link", { name: "Export reviews as CSV" });
  const [download] = await Promise.all([page.waitForEvent("download"), exportLink.click()]);
  const path = await download.path();
  if (!path) throw new Error("The browser did not save the CSV download.");
  const csv = await readFile(path, "utf8");
  expect(csv.trim().split("\r\n")).toHaveLength(4);
  expect(csv).toContain('"5","Known good sourdough review"');
  expect(csv).toContain('"2","Known good long queue review"');

  // A later refresh succeeds (persisted by the fixture) and the page reloads its server data.
  expect((await request.get(`${fixture}/retry-succeeded`)).ok()).toBe(true);
  await page.reload();
  await expect(header).toContainText("Ingested");
  await expect(header).not.toContainText("Refresh failed");
  await expect(page.getByRole("main")).not.toContainText("The last refresh didn't finish");
  await expect(panel).not.toContainText("This was a refresh of reviews already collected");
  await expect(saved).toContainText("Newly collected croissant review");
  await expect(saved).toContainText("Known good sourdough review");
  await expect(refreshCard).toContainText("Current dataset: 4 reviews.");
  await expect(summary).toContainText(
    "The last successful collection (2026-11-28 09:01:00 UTC) added 1 review new to this dataset.",
  );
});

test("My Targets still lists the analysis and opens its known-good dataset after a failed refresh", async ({
  page,
}) => {
  await login(page);
  await page.goto("/analysis-targets");
  await page.getByRole("link", { name: "Open Refresh failure bakery" }).click();
  await expect(page).toHaveURL(workspacePath);
  await expect(page.getByRole("list", { name: "Saved reviews" })).toContainText(
    "Known good sourdough review",
  );
});
