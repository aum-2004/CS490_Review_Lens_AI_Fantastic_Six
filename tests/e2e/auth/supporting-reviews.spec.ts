import { interceptQuestionPosts } from "../../helpers/intercept-question-posts";
import { expect, test } from "@playwright/test";

const targetId = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1";
const citedIds = Array.from(
  { length: 6 },
  (_, index) => `d1000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
);

test("links current and saved answers to their supporting reviews", async ({ page }) => {
  test.setTimeout(60_000);
  await interceptQuestionPosts(page, (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          targetId,
          outcome: "answered",
          answer: `Supported observation [${citedIds[5]}].`,
          citedReviewIds: citedIds,
        },
      },
    }),
  );
  await page.goto(`/login?next=${encodeURIComponent(`/analysis-targets/${targetId}`)}`);
  await page.getByLabel("Email *").fill("supporting-fixture@example.com");
  await page.getByLabel("Password *").fill("dummy-password");
  await page
    .getByRole("form", { name: "Sign in" })
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(page).toHaveURL(`/analysis-targets/${targetId}`, { timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Evidence studio");
  const questions = page.getByRole("region", { name: "Review questions" });
  await questions.getByLabel(/Question/).fill("What stands out?");
  await questions.getByRole("button", { name: "Ask question" }).click();
  await expect(questions).toContainText("Supported observation [6].");
  await expect(questions).toContainText("not the complete saved review dataset");
  await expect(
    questions.getByRole("list", { name: "Supporting Reviews", exact: true }).getByRole("listitem"),
  ).toHaveCount(6);
  // The full dataset includes review 7; this answer cites only reviews 1–6.
  await expect(page.getByRole("list", { name: "Saved reviews" })).toContainText(
    "Evidence studio saved review 7.",
  );
  const all = questions.getByRole("list", { name: "Supporting Reviews", exact: true });
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(all).toBeVisible();
    await expect(questions.getByText(/View all .* supporting reviews/)).toHaveCount(0);
    await expect(questions.locator("details")).toHaveCount(0);
    await expect(all.getByRole("listitem")).toHaveCount(6);
    await expect(all).toContainText("[6] 4 out of 5");
    await expect(all).toContainText("Evidence studio saved review 6.");
    await expect(all).toContainText("2026-11-01");
    await expect(all).not.toContainText("Evidence studio saved review 7.");
    await expect(all).not.toContainText("Fixture reviewer");
    await expect(all).not.toContainText(citedIds[5]);
    const citation = questions.getByRole("link", { name: "Go to supporting review 6" });
    await citation.focus();
    await citation.press("Enter");
    const highlighted = all.locator("li:target");
    await expect(highlighted).toContainText("Evidence studio saved review 6.");
    await expect(highlighted).toBeInViewport();
    await expect(highlighted).toHaveCSS("outline-style", "solid");
    await expect(highlighted).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `test-results/s3-014-supporting-reviews-${width}.png`,
      fullPage: true,
    });
  }
  await page.route(`**/api/analysis-targets/${targetId}/questions`, (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          targetId,
          exchanges: [0, 1].map((index) => ({
            id: `eeeeeeee-eeee-4eee-8eee-00000000000${index}`,
            question: `Saved question ${index + 1}?`,
            answer: `Saved observation [${citedIds[index]}].`,
            outcome: "answered",
            citedReviewIds: [citedIds[index]],
            createdAt: "2026-11-28T10:00:00Z",
          })),
        },
      },
    }),
  );
  await page.reload();
  const history = questions.getByRole("region", { name: "Saved Q&A history" });
  await history.getByText("Saved question 1?", { exact: true }).click();
  await history.getByText("Saved question 2?", { exact: true }).click();
  const savedLinks = history.getByRole("link", { name: "Go to supporting review 1" });
  await expect(savedLinks).toHaveCount(2);
  await savedLinks.nth(1).click();
  const savedHighlight = history.locator("li:target");
  await expect(savedHighlight).toContainText("Evidence studio saved review 2.");
  await expect(savedHighlight).toBeInViewport();
  await expect(savedHighlight).toHaveCSS("outline-style", "solid");
  await savedLinks.nth(0).click();
  await expect(savedHighlight).toContainText("Evidence studio saved review 1.");
});
