import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

// S3-008: the owner clears an analysis's saved Q&A history from the workspace. Uses a dedicated
// fixture account so clearing never changes the history other scenarios expect.
const fixture = "http://127.0.0.1:54329/fixture/clear-history";
const targetId = "c8000000-0000-4000-8000-000000000001";
const workspace = `/analysis-targets/${targetId}`;

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ request }) => {
  await request.get(`${fixture}/reset`);
});

async function signIn(page: Page) {
  await page.goto(`/login?next=${encodeURIComponent(workspace)}`);
  await page.getByLabel("Email *").fill("clear-history-fixture@example.com");
  await page.getByLabel("Password *").fill("dummy-password");
  await page
    .getByRole("form", { name: "Sign in" })
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(page).toHaveURL(workspace);
}

const historyPanel = (page: Page) => page.getByRole("region", { name: "Saved Q&A history" });
const clearButton = (page: Page) =>
  historyPanel(page).getByRole("button", { name: "Clear Q&A history" });
const confirmDialog = (page: Page) => page.getByRole("dialog", { name: "Clear Q&A history?" });

test("clears only the saved Q&A history after confirmation, and it stays cleared", async ({
  page,
}) => {
  await signIn(page);
  await expect(historyPanel(page).getByRole("listitem")).toHaveCount(2, { timeout: 20_000 });

  // Cancel and Escape keep the history and return focus to the button.
  await clearButton(page).click();
  await expect(confirmDialog(page)).toBeVisible();
  await expect(confirmDialog(page)).toContainText(
    "The analysis, its source, saved reviews and ingestion summary are kept.",
  );
  await expect(confirmDialog(page).getByRole("button", { name: "Cancel" })).toBeFocused();
  await confirmDialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(confirmDialog(page)).toBeHidden();
  await expect(clearButton(page)).toBeFocused();
  await clearButton(page).click();
  await page.keyboard.press("Escape");
  await expect(confirmDialog(page)).toBeHidden();
  await expect(historyPanel(page).getByRole("listitem")).toHaveCount(2);

  await clearButton(page).click();
  await confirmDialog(page).getByRole("button", { name: "Clear history" }).click();

  await expect(confirmDialog(page)).toBeHidden();
  await expect(historyPanel(page).getByRole("listitem")).toHaveCount(0);
  await expect(historyPanel(page)).toContainText("No saved Q&A yet.");
  await expect(historyPanel(page).getByText("Q&A history cleared.")).toHaveAttribute(
    "aria-live",
    "polite",
  );
  await expect(clearButton(page)).toBeFocused();

  // S3-BR-012: the analysis and its reviews are kept.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Clear history cafe");
  await expect(page.getByRole("list", { name: "Saved reviews" })).toContainText(
    "Saved review for Clear history cafe",
  );

  await page.reload();
  await expect(historyPanel(page)).toContainText("No saved Q&A yet.");
  await expect(historyPanel(page).getByRole("listitem")).toHaveCount(0);
  await expect(historyPanel(page).getByText("Q&A history cleared.")).toHaveCount(0);

  // S3-018: the Markdown export now has no history.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Export analysis as Markdown" }).click(),
  ]);
  const path = await download.path();
  if (!path) throw new Error("The browser did not save the Markdown download.");
  const markdown = await readFile(path, "utf8");
  expect(markdown).toContain("No Q&A history is saved for this analysis.");
  expect(markdown).not.toContain("Clear history espresso?");
});

test("a failed clear keeps the history and explains the failure", async ({ page, request }) => {
  await signIn(page);
  await expect(historyPanel(page).getByRole("listitem")).toHaveCount(2, { timeout: 20_000 });
  await request.get(`${fixture}/fail-next`);

  await clearButton(page).click();
  await confirmDialog(page).getByRole("button", { name: "Clear history" }).click();

  await expect(confirmDialog(page).getByRole("alert")).toHaveText(
    "We couldn't clear the Q&A history. Please try again.",
  );
  await confirmDialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(historyPanel(page).getByRole("listitem")).toHaveCount(2);
  await page.reload();
  await expect(historyPanel(page).getByRole("listitem")).toHaveCount(2, { timeout: 20_000 });
});

test("cannot clear while a question is being answered", async ({ page }) => {
  let answer: () => void = () => {};
  await page.route(`**/api/analysis-targets/${targetId}/questions`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await new Promise<void>((resolve) => (answer = resolve));
    await route.fulfill({
      json: {
        success: true,
        data: {
          targetId,
          outcome: "out_of_scope",
          answer: "I can only answer questions about these reviews.",
          citedReviewIds: [],
          history: { saved: false, reason: "QA_HISTORY_UNAVAILABLE" },
        },
      },
    });
  });
  await signIn(page);
  await expect(historyPanel(page).getByRole("listitem")).toHaveCount(2, { timeout: 20_000 });

  await page.getByRole("textbox", { name: "Question", exact: true }).fill("What is the weather?");
  await page.getByRole("button", { name: "Ask question", exact: true }).click();
  await expect(page.getByRole("button", { name: "Asking…" })).toBeVisible();
  await expect(clearButton(page)).toBeDisabled();

  answer();
  await expect(page.getByText("I can only answer questions about these reviews.")).toBeVisible();
  await expect(clearButton(page)).toBeEnabled();
});
