import { expect, test } from "@playwright/test";

const bakery = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const cafe = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
test("restores ordered persisted history across reload, switches, Back, and mobile", async ({
  page,
}) => {
  await page.goto(`/login?next=${encodeURIComponent(`/analysis-targets/${bakery}`)}`);
  await page.getByLabel("Email *").fill("fixture@example.com");
  await page.getByLabel("Password *").fill("dummy-password");
  await page
    .getByRole("form", { name: "Sign in" })
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  const history = page.getByRole("region", { name: "Saved Q&A history" });
  await expect(history.getByRole("listitem")).toHaveCount(2, { timeout: 20_000 });
  await expect(history.getByRole("listitem").nth(0)).toContainText("Bakery bread quality?");
  await expect(history.getByRole("listitem").nth(1)).toContainText("Bakery queue length?");
  const question = page.getByRole("textbox", { name: "Question", exact: true });
  const firstSummary = history.locator("summary").first();
  const firstResponse = history.getByText("Saved response: Bakery bread quality?", { exact: true });
  await expect(firstSummary).toHaveText("Bakery bread quality?");
  await expect(firstResponse).not.toBeVisible();
  expect(
    await history.evaluate((section) => {
      const composer = document.querySelector("textarea");
      return (
        !!composer && section.getBoundingClientRect().top > composer.getBoundingClientRect().bottom
      );
    }),
  ).toBe(true);
  await firstSummary.focus();
  await page.keyboard.press("Enter");
  await expect(firstResponse).toBeVisible();
  await expect(
    history.getByText("Saved response: Bakery queue length?", { exact: true }),
  ).not.toBeVisible();
  await page.keyboard.press("Space");
  await expect(firstResponse).not.toBeVisible();
  await expect(question).toHaveValue("");
  await page.reload();
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await expect(firstResponse).not.toBeVisible();
  const workspaceHeading = page.getByRole("heading", { name: "A bakery", level: 1 });
  const headingBefore = await workspaceHeading.evaluate(
    (heading) => heading.getBoundingClientRect().top + window.scrollY,
  );
  await page.getByRole("button", { name: "Switch target: A bakery" }).click();
  const switcher = page.getByRole("navigation", { name: "Switch analysis target" });
  await expect(switcher).toBeVisible();
  const headingAfter = await workspaceHeading.evaluate(
    (heading) => heading.getBoundingClientRect().top + window.scrollY,
  );
  expect(headingAfter).toBeCloseTo(headingBefore, 1);
  await expect(switcher).not.toContainText("https://");
  await expect(switcher.getByRole("link", { name: "A coffee shop", exact: true })).toHaveAttribute(
    "href",
    `/analysis-targets/${cafe}`,
  );
  await page.keyboard.press("Escape");
  await page
    .getByRole("navigation", { name: "Saved analyses" })
    .getByRole("link", { name: "A coffee shop", exact: true })
    .click();
  await expect(history).toContainText("Cafe espresso taste?");
  await expect(history).not.toContainText("Bakery bread quality?");
  await page.goBack();
  await expect(history).toContainText("Bakery bread quality?");
  await expect(history).not.toContainText("Cafe espresso taste?");
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await firstSummary.click();
  await expect(firstResponse).toBeVisible();
  await workspaceHeading.scrollIntoViewIfNeeded();
  const mobileHeadingBefore = await workspaceHeading.evaluate(
    (heading) => heading.getBoundingClientRect().top + window.scrollY,
  );
  await page.getByRole("button", { name: "Switch target: A bakery" }).click();
  await expect(switcher).toBeVisible();
  const mobileHeadingAfter = await workspaceHeading.evaluate(
    (heading) => heading.getBoundingClientRect().top + window.scrollY,
  );
  expect(mobileHeadingAfter).toBeCloseTo(mobileHeadingBefore, 1);
  await page.screenshot({ path: "test-results/s3-007-switcher-mobile.png", fullPage: true });
  // The floating list intentionally overlaps the summary; dismiss from outside that overlay.
  await page.getByRole("heading", { name: "Saved analyses", exact: true }).click();
  await expect(switcher).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: "test-results/s3-007-history-mobile.png", fullPage: true });
  const response = await page.request.get(`/api/analysis-targets/${cafe}/questions`);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("private");
  expect(response.headers()["cache-control"]).toContain("no-store");
  const foreign = await page.request.get(
    "/api/analysis-targets/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1/questions",
  );
  expect(foreign.status()).toBe(404);
  expect(JSON.stringify(await foreign.json())).not.toContain("Cafe espresso");
});
