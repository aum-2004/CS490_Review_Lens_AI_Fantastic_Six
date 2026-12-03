import { expect, test, type Page } from "@playwright/test";
import type { ReviewResponse } from "../../../src/types/review-response";

// The first two tests isolate frontend behavior with explicitly mocked response HTTP traffic.
// The final test exercises G-003's real HTTP auth/ownership boundaries with the local auth fixture.
// No test here claims to verify a real response table through PostgREST; SQL tests cover that table.
const targetA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const targetB = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const targetPath = `/analysis-targets/${targetA}`;
async function login(page: Page, email = "fixture@example.com") {
  await page.goto(`/login?next=${encodeURIComponent(targetPath)}`);
  await page.getByLabel("Email *").fill(email);
  await page.getByLabel("Password *").fill("dummy-password");
  await page
    .getByRole("form", { name: "Sign in" })
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
}

test("authenticated frontend shares editor state, reopens after reload, isolates targets, and confirms deletion", async ({
  page,
}) => {
  let saved: ReviewResponse | null = null;
  let mutations = 0;
  await page.route("**/api/analysis-targets/*/review-responses**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const targetId = path.split("/")[3];
    const json = (data: unknown, status = 200) =>
      route.fulfill({ status, json: { success: true, data } });
    if (request.method() === "GET")
      return json({
        targetId,
        responses: targetId === targetA && saved ? [saved] : [],
        nextCursor: null,
      });
    if (request.method() === "POST") {
      mutations += 1;
      const body = request.postDataJSON();
      saved = {
        id: "dddddddd-dddd-4ddd-8ddd-ddddddddddd1",
        analysisTargetId: targetId,
        reviewId: body.reviewId,
        responseText: body.responseText,
        status: "draft",
        createdAt: "2026-12-02T12:00:00Z",
        updatedAt: "2026-12-02T12:00:00Z",
      };
      return json({ targetId, response: saved }, 201);
    }
    if (request.method() === "PATCH" && saved) {
      mutations += 1;
      const change = request.postDataJSON();
      saved = {
        ...saved,
        responseText: change.responseText ?? saved.responseText,
        status:
          change.status ?? (change.responseText !== saved.responseText ? "draft" : saved.status),
        updatedAt: "2026-12-02T12:01:00Z",
      };
      return json({ targetId, response: saved });
    }
    if (request.method() === "DELETE" && saved) {
      mutations += 1;
      const responseId = saved.id;
      saved = null;
      return json({ targetId, responseId });
    }
    return route.abort();
  });
  await login(page);
  await expect(page).toHaveURL(targetPath);
  const browser = page.getByRole("region", { name: "Review browser" });
  const manager = page.getByLabel("Response Manager", { exact: true });
  const stats = manager.getByRole("region", { name: "Response statistics" });
  const metric = (label: string) =>
    stats.getByText(label, { exact: true }).locator("..").locator("p").last();
  await expect(metric("Total reviews")).toHaveText("1");
  await expect(metric("No response")).toHaveText("1");
  await browser.getByRole("button", { name: "Write a response" }).click();
  await page.getByLabel("Your response *").fill("Thank you for visiting our bakery.");
  await page.getByRole("button", { name: "Save response", exact: true }).click();
  await expect(manager).toContainText("Thank you for visiting our bakery.");
  await expect(metric("Draft")).toHaveText("1");
  await manager.getByLabel("Response status", { exact: true }).selectOption("ready_to_post");
  await expect(metric("Ready to Post")).toHaveText("1");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const beforeCopy = mutations;
  await page.getByRole("button", { name: "Copy saved response" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("Thank you for visiting our bakery.");
  expect(mutations).toBe(beforeCopy);
  await expect(metric("Ready to Post")).toHaveText("1");
  await manager.getByLabel("Response status", { exact: true }).selectOption("manually_posted");
  await expect(metric("Manually Posted")).toHaveText("1");
  await page.screenshot({ path: "test-results/g005-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/g005-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page
    .getByLabel("Response editor", { exact: true })
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await page.reload();
  await expect(manager.getByLabel("Response status", { exact: true })).toHaveValue(
    "manually_posted",
  );
  await manager.getByRole("button", { name: "Open saved response" }).click();
  await expect(page.getByLabel("Your response *")).toHaveValue(
    "Thank you for visiting our bakery.",
  );
  await page.getByLabel("Your response *").fill("We appreciate your feedback.");
  await page.getByRole("button", { name: "Save response", exact: true }).click();
  await expect(manager).toContainText("We appreciate your feedback.");
  await expect(metric("Draft")).toHaveText("1");
  await expect(metric("Manually Posted")).toHaveText("0");
  await manager.getByLabel("Filter by response status").selectOption("manually_posted");
  await expect(manager).toContainText("No reviews match this response filter.");
  await expect(metric("Total reviews")).toHaveText("1");
  await expect(browser.getByRole("list", { name: "Saved reviews" })).toContainText(
    "Saved review for A bakery",
  );
  await manager.getByLabel("Filter by response status").selectOption("all");
  await page
    .getByLabel("Response editor", { exact: true })
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await page.goto(`/analysis-targets/${targetB}`);
  await expect(manager).toContainText("No saved response");
  await expect(metric("No response")).toHaveText("1");
  await expect(manager).not.toContainText("We appreciate your feedback.");
  await page.goto(targetPath);
  await browser.getByRole("button", { name: "Open saved response" }).click();
  await page.getByRole("button", { name: "Delete response", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Delete saved response?" })
    .getByRole("button", { name: "Delete response", exact: true })
    .click();
  await expect(manager).toContainText("No saved response");
  await expect(browser.getByRole("list", { name: "Saved reviews" })).toContainText(
    "Saved review for A bakery",
  );
  await page.getByRole("button", { name: "fixture@example.com", exact: true }).click();
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("form", { name: "Sign in" })).toBeVisible();
  await login(page, "fixture-b@example.com");
  await expect(page.getByRole("main")).toContainText(
    "This target isn't available to your account.",
  );
  await expect(page.getByLabel("Response Manager", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText("We appreciate your feedback.");
});

test("response load failure preserves authenticated review browsing and supports retry", async ({
  page,
}) => {
  let fail = true;
  await page.route("**/api/analysis-targets/*/review-responses**", (route) =>
    route.fulfill({
      status: fail ? 500 : 200,
      json: fail
        ? { success: false, error: { code: "UNEXPECTED_ERROR", message: "Unavailable" } }
        : { success: true, data: { targetId: targetA, responses: [], nextCursor: null } },
    }),
  );
  await login(page);
  await expect(page.getByRole("list", { name: "Saved reviews" })).toContainText(
    "Saved review for A bakery",
  );
  const manager = page.getByLabel("Response Manager", { exact: true });
  await expect(manager.getByRole("button", { name: "Retry loading responses" })).toBeVisible();
  await expect(manager.getByText("No saved response")).toHaveCount(0);
  fail = false;
  await manager.getByRole("button", { name: "Retry loading responses" }).click();
  await expect(manager).toContainText("No saved response");
});

test("published response routes reject anonymous requests and another account's target", async ({
  page,
  request,
}) => {
  const endpoint = `/api/analysis-targets/${targetA}/review-responses`;
  const missingResponse = `${endpoint}/dddddddd-dddd-4ddd-8ddd-ddddddddddd1`;
  for (const response of [
    await request.get(endpoint),
    await request.post(endpoint, {
      data: { reviewId: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1", responseText: "Synthetic" },
    }),
    await request.patch(missingResponse, { data: { status: "draft" } }),
    await request.delete(missingResponse),
  ]) {
    expect(response.status()).toBe(401);
    expect(response.headers()["cache-control"]).toContain("no-store");
    expect((await response.json()).error.code).toBe("AUTH_REQUIRED");
  }
  await login(page, "fixture-b@example.com");
  await expect(page.getByRole("main")).toContainText(
    "This target isn't available to your account.",
  );
  for (const response of [
    await page.request.get(endpoint),
    await page.request.post(endpoint, {
      data: { reviewId: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1", responseText: "Synthetic" },
    }),
    await page.request.patch(missingResponse, { data: { status: "draft" } }),
    await page.request.delete(missingResponse),
  ]) {
    expect(response.status()).toBe(404);
    expect((await response.json()).error.code).toBe("TARGET_NOT_FOUND");
  }
});
