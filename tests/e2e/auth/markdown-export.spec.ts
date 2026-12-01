import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

// S3-018: the signed-in owner downloads the saved analysis as Markdown from its workspace.
const bakery = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";

test("downloads the active analysis as Markdown with its source, ingestion and Q&A history", async ({
  page,
}) => {
  await page.goto(`/login?next=${encodeURIComponent(`/analysis-targets/${bakery}`)}`);
  await page.getByLabel("Email *").fill("fixture@example.com");
  await page.getByLabel("Password *").fill("dummy-password");
  await page
    .getByRole("form", { name: "Sign in" })
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(page).toHaveURL(`/analysis-targets/${bakery}`);

  const exportLink = page.getByRole("link", { name: "Export analysis as Markdown" });
  await expect(exportLink).toHaveAttribute("href", `/api/analysis-targets/${bakery}/export`);
  const [download] = await Promise.all([page.waitForEvent("download"), exportLink.click()]);

  expect(download.suggestedFilename()).toBe(`analysis-target-${bakery}-analysis.md`);
  const path = await download.path();
  if (!path) throw new Error("The browser did not save the Markdown download.");
  const markdown = await readFile(path, "utf8");
  expect(markdown.startsWith("# A bakery\n\nExported from ReviewLens AI on ")).toBe(true);
  expect(markdown).toContain("- **Source URL:** `https://www.google.com/maps/place/A+Bakery`");
  expect(markdown).toContain("## Ingestion summary");
  expect(markdown).toContain("- **Saved reviews:** 1 review");
  expect(markdown).toContain("### 1. Bakery bread quality?");
  expect(markdown).toContain("### 2. Bakery queue length?");
  expect(markdown).toContain("> Saved response: Bakery bread quality?");
  // Nothing from the same user's other analysis.
  expect(markdown).not.toContain("A coffee shop");
  expect(markdown).not.toContain("Cafe espresso taste?");
});
