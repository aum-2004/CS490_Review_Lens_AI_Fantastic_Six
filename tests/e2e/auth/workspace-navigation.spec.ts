import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, email: string) {
  await page.goto("/login?next=%2Fanalysis-targets");
  await page.getByLabel("Email *").fill(email);
  await page.getByLabel("Password *").fill("dummy-password");
  await page
    .getByRole("form", { name: "Sign in" })
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(page).toHaveURL("/analysis-targets");
}

test("Workspace remembers the last owned selection across My Targets and reload without crossing accounts", async ({
  page,
  context,
}) => {
  await login(page, "fixture@example.com");
  const main = page.getByRole("navigation", { name: "Main navigation" });
  const workspace = main.getByRole("link", { name: "Workspace", exact: true });
  await page
    .getByRole("navigation", { name: "Saved analyses" })
    .getByRole("link", { name: "A coffee shop", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("A coffee shop");
  const coffeePath = new URL(page.url()).pathname;
  await main.getByRole("link", { name: "My Targets", exact: true }).click();
  await page.reload();
  await expect(workspace).toHaveAttribute("href", coffeePath);
  await workspace.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("A coffee shop");
  await page
    .getByRole("navigation", { name: "Saved analyses" })
    .getByRole("link", { name: "A bakery", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("A bakery");
  const bakeryPath = new URL(page.url()).pathname;
  await main.getByRole("link", { name: "My Targets", exact: true }).click();
  await expect(workspace).toHaveAttribute("href", bakeryPath);

  await context.clearCookies();
  await login(page, "fixture-b@example.com");
  await expect(workspace).toHaveAttribute("href", "/analysis-targets");
  await page.evaluate(
    (id) =>
      sessionStorage.setItem("reviewlens-last-target:00000000-0000-4000-8000-000000000010", id),
    coffeePath.split("/").pop()!,
  );
  await page.reload();
  await expect(workspace).toHaveAttribute("href", "/analysis-targets");
  expect((await page.request.get(`/api${coffeePath}/questions`)).status()).toBe(404);
});

test("Workspace opens target creation for an account with no saved targets", async ({ page }) => {
  await login(page, "empty-fixture@example.com");
  const workspace = page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Workspace", exact: true });
  await expect(workspace).toHaveAttribute("href", "/analysis-targets/new");
  await workspace.click();
  await expect(page).toHaveURL("/analysis-targets/new");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Create a new target");
});

test("the floating target list scrolls without moving the workspace on desktop or mobile", async ({
  page,
}) => {
  await login(page, "creation-fixture@example.com");
  let targetPath = "";
  for (let index = 1; index <= 12; index++) {
    const response = await page.request.post("/api/analysis-targets", {
      data: {
        name: `Dropdown test ${index}`,
        sourceUrl: `https://www.google.com/maps/place/Dropdown+Test+${index}`,
      },
    });
    expect(response.status()).toBe(201);
    targetPath = `/analysis-targets/${(await response.json()).data.id}`;
  }
  await page.goto(targetPath);
  const heading = page.getByRole("heading", { level: 1 });
  const trigger = page.getByRole("button", {
    name: "Switch target: Dropdown test 12",
    exact: true,
  });
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 812 });
    const before = await heading.evaluate(
      (element) => element.getBoundingClientRect().top + scrollY,
    );
    await trigger.click();
    const nav = page.getByRole("navigation", { name: "Switch analysis target" });
    const list = nav.locator("ul");
    expect(
      await list.evaluate(
        (element) =>
          getComputedStyle(element).overflowY === "auto" &&
          element.scrollHeight > element.clientHeight,
      ),
    ).toBe(true);
    await nav.getByRole("link", { name: "Dropdown test 1", exact: true }).scrollIntoViewIfNeeded();
    expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(
      await heading.evaluate((element) => element.getBoundingClientRect().top + scrollY),
    ).toBeCloseTo(before, 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await nav.getByRole("link", { name: "Dropdown test 1", exact: true }).focus();
    await page.screenshot({
      path: `test-results/s3-007-scrollable-switcher-${width}.png`,
      fullPage: true,
    });
    await page.keyboard.press("Escape");
    await expect(nav).not.toBeVisible();
    await expect(trigger).toBeFocused();
  }
});
