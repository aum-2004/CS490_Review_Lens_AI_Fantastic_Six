import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

// S3-018: the signed-in owner downloads the saved analysis as Markdown from its workspace. The file
// must always be the active analysis's, including after switching analyses and going Back.
const bakery = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const cafe = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";

async function signIn(page: Page) {
  await page.goto(`/login?next=${encodeURIComponent(`/analysis-targets/${bakery}`)}`);
  await page.getByLabel("Email *").fill("fixture@example.com");
  await page.getByLabel("Password *").fill("dummy-password");
  await page
    .getByRole("form", { name: "Sign in" })
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(page).toHaveURL(`/analysis-targets/${bakery}`);
}

/** Downloads the active workspace's Markdown export and returns its file name and content. */
async function downloadMarkdown(page: Page, targetId: string) {
  const exportLink = page.getByRole("link", { name: "Export analysis as Markdown" });
  await expect(exportLink).toHaveAttribute("href", `/api/analysis-targets/${targetId}/export`);
  const [download] = await Promise.all([page.waitForEvent("download"), exportLink.click()]);
  const path = await download.path();
  if (!path) throw new Error("The browser did not save the Markdown download.");
  return { filename: download.suggestedFilename(), markdown: await readFile(path, "utf8") };
}

function expectBakery({ filename, markdown }: { filename: string; markdown: string }) {
  expect(filename).toBe(`analysis-target-${bakery}-analysis.md`);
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
}

test("downloads the active analysis as Markdown with its source, ingestion and Q&A history", async ({
  page,
}) => {
  await signIn(page);
  expectBakery(await downloadMarkdown(page, bakery));
});

test("the Markdown export follows the active analysis across a switch and Back", async ({
  page,
}) => {
  await signIn(page);
  expectBakery(await downloadMarkdown(page, bakery));

  await page.getByRole("button", { name: "Switch target: A bakery" }).click();
  await page
    .getByRole("navigation", { name: "Switch analysis target" })
    .getByRole("link", { name: "A coffee shop", exact: true })
    .click();
  await expect(page).toHaveURL(`/analysis-targets/${cafe}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("A coffee shop");

  const coffee = await downloadMarkdown(page, cafe);
  expect(coffee.filename).toBe(`analysis-target-${cafe}-analysis.md`);
  expect(coffee.markdown.startsWith("# A coffee shop\n\nExported from ReviewLens AI on ")).toBe(
    true,
  );
  expect(coffee.markdown).toContain("### 1. Cafe espresso taste?");
  expect(coffee.markdown).not.toContain("### 2.");
  expect(coffee.markdown).not.toContain("A bakery");
  expect(coffee.markdown).not.toContain("Bakery bread quality?");

  await page.goBack();
  await expect(page).toHaveURL(`/analysis-targets/${bakery}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("A bakery");
  expectBakery(await downloadMarkdown(page, bakery));
});
