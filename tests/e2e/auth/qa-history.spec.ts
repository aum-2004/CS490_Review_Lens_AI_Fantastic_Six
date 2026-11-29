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
  await page.reload();
  await expect(history.getByRole("listitem")).toHaveCount(2);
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
