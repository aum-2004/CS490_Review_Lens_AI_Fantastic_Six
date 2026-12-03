import { expect, test, type Page } from "@playwright/test";

// Real browser -> Next API -> Supabase SDK -> PostgREST -> PostgreSQL. Only authentication is
// the existing local fixture. No response interception, persistence double or provider calls.
const target = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const second = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const otherOwner = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const review = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const path = `/analysis-targets/${target}`;

async function login(page: Page, email = "fixture@example.com", destination = path) {
  await page.goto(`/login?next=${encodeURIComponent(destination)}`);
  await page.getByLabel("Email *").fill(email);
  await page.getByLabel("Password *").fill("dummy-password");
  await page
    .getByRole("form", { name: "Sign in" })
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(page).toHaveURL(destination);
}

async function logout(page: Page, email: string) {
  await page.getByRole("button", { name: email, exact: true }).click();
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("form", { name: "Sign in" })).toBeVisible();
}

test("persists the complete owner-isolated response workflow through real PostgREST", async ({
  page,
}) => {
  test.setTimeout(120_000);
  let mutations = 0;
  page.on("request", (request) => {
    if (request.url().includes("/review-responses") && request.method() !== "GET") mutations++;
  });
  await login(page);
  const manager = page.getByRole("region", { name: "Response Manager", exact: true });
  const browser = page.getByRole("region", { name: "Review browser" });
  const metric = (label: string) =>
    manager
      .getByRole("region", { name: "Response statistics" })
      .getByText(label, { exact: true })
      .locator("..")
      .locator("p")
      .last();
  const savedRow = () =>
    manager.getByRole("listitem").filter({ hasText: "Excellent real database bread" });
  await expect(metric("Total reviews")).toHaveText("2");
  await expect(metric("No response")).toHaveText("2");
  await page.getByLabel("Minimum rating").fill("4");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(browser.getByRole("list", { name: "Saved reviews" })).not.toContainText(
    "Long real database queue",
  );
  await expect(manager.getByRole("list")).toContainText("Long real database queue");
  await manager.getByLabel("Filter by response status").selectOption("none");
  await browser.getByRole("button", { name: "Write a response" }).click();
  await page.getByLabel("Your response *").fill("Thank you from the real response database.");
  await page.getByRole("button", { name: "Save response", exact: true }).click();
  await expect(metric("Draft")).toHaveText("1");
  await expect(metric("No response")).toHaveText("1");
  await manager.getByLabel("Filter by response status").selectOption("all");
  await savedRow().getByLabel("Response status", { exact: true }).selectOption("ready_to_post");
  await expect(metric("Ready to Post")).toHaveText("1");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const beforeCopy = mutations;
  await page.getByRole("button", { name: "Copy saved response" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("Thank you from the real response database.");
  expect(mutations).toBe(beforeCopy);
  await expect(savedRow().getByLabel("Response status", { exact: true })).toHaveValue(
    "ready_to_post",
  );
  await savedRow().getByLabel("Response status", { exact: true }).selectOption("manually_posted");
  await expect(metric("Manually Posted")).toHaveText("1");
  await page.reload();
  await expect(savedRow().getByLabel("Response status", { exact: true })).toHaveValue(
    "manually_posted",
  );
  await savedRow().getByRole("button", { name: "Open saved response" }).click();
  await expect(page.getByLabel("Your response *")).toHaveValue(
    "Thank you from the real response database.",
  );
  await page.getByLabel("Your response *").fill("Updated persisted response.");
  await page.getByRole("button", { name: "Save response", exact: true }).click();
  await expect(metric("Draft")).toHaveText("1");
  await expect(metric("Manually Posted")).toHaveText("0");
  const list = await page.request.get(`/api/analysis-targets/${target}/review-responses`);
  expect(list.status()).toBe(200);
  const responseId = (await list.json()).data.responses[0].id;
  const duplicate = await page.request.post(`/api/analysis-targets/${target}/review-responses`, {
    data: { reviewId: review, responseText: "Duplicate must not replace the persisted response" },
  });
  expect(duplicate.status()).toBe(409);
  expect((await duplicate.json()).error.code).toBe("RESPONSE_EXISTS");
  const mismatch = await page.request.patch(
    `/api/analysis-targets/${second}/review-responses/${responseId}`,
    { data: { status: "manually_posted" } },
  );
  expect(mismatch.status()).toBe(404);
  expect((await mismatch.json()).error.code).toBe("RESPONSE_NOT_FOUND");
  await manager.getByLabel("Filter by response status").selectOption("manually_posted");
  await expect(manager).toContainText("No reviews match this response filter.");
  await expect(metric("Total reviews")).toHaveText("2");
  await manager.getByLabel("Filter by response status").selectOption("all");
  await page.goto(`/analysis-targets/${second}`);
  await expect(metric("Total reviews")).toHaveText("1");
  await expect(metric("No response")).toHaveText("1");
  await expect(manager).not.toContainText("Updated persisted response.");
  await logout(page, "fixture@example.com");
  await login(page, "fixture-b@example.com");
  await expect(page.getByRole("main")).toContainText(
    "This target isn't available to your account.",
  );
  expect(
    (await page.request.get(`/api/analysis-targets/${target}/review-responses`)).status(),
  ).toBe(404);
  expect(
    (
      await page.request.patch(`/api/analysis-targets/${target}/review-responses/${responseId}`, {
        data: { status: "draft" },
      })
    ).status(),
  ).toBe(404);
  await page.goto(`/analysis-targets/${otherOwner}`);
  await expect(metric("No response")).toHaveText("1");
  await expect(manager).not.toContainText("Updated persisted response.");
  await logout(page, "fixture-b@example.com");
  await login(page);
  await savedRow().getByRole("button", { name: "Open saved response" }).click();
  await expect(page.getByLabel("Your response *")).toHaveValue("Updated persisted response.");
  await page.getByRole("button", { name: "Delete response", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Delete saved response?" })
    .getByRole("button", { name: "Delete response", exact: true })
    .click();
  await expect(metric("No response")).toHaveText("2");
  await expect(metric("Draft")).toHaveText("0");
  await expect(
    browser.getByRole("list", { name: "Saved reviews" }).getByRole("listitem"),
  ).toHaveCount(2);
  await page.reload();
  await expect(metric("No response")).toHaveText("2");
});
