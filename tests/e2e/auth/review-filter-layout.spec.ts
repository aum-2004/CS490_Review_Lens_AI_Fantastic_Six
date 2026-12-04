import { mkdir } from "node:fs/promises";
import { expect, test, webkit, type Page } from "@playwright/test";

const bakery = "/analysis-targets/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const viewportWidths = [320, 375, 390, 768, 1024, 1440];
const screenshotWidths = [768, 1024, 1440];

async function login(page: Page) {
  await page.goto(`/login?next=${encodeURIComponent(bakery)}`);
  await page.getByLabel("Email *").fill("fixture@example.com");
  await page.getByLabel("Password *").fill("dummy-password");
  await page
    .getByRole("form", { name: "Sign in" })
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(page).toHaveURL(bakery);
}

async function verifyDateFilterLayout(page: Page, browserName: string) {
  const filters = page.getByRole("form", { name: "Review filters" });
  const measurements: Array<{ width: number; label: string; controlWidth: number }> = [];
  const screenshotRoot = process.env.DATE_FILTER_SCREENSHOT_DIR;
  const screenshotDir = screenshotRoot ? `${screenshotRoot}/${browserName}` : undefined;
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
  const nativePickerSupport = new Map<string, boolean>();

  for (const label of ["Start date", "End date"]) {
    const input = filters.getByLabel(label, { exact: true });
    const supported = await input.evaluate((element) => {
      const dateInput = element as HTMLInputElement;
      if (typeof dateInput.showPicker !== "function") {
        dateInput.addEventListener("click", () => {
          dateInput.setAttribute("data-picker-fallback-clicked", "true");
        });
        return false;
      }

      const showPicker = dateInput.showPicker.bind(dateInput);
      dateInput.showPicker = () => {
        showPicker();
        dateInput.setAttribute("data-native-picker-opened", "true");
      };
      return true;
    });
    nativePickerSupport.set(label, supported);
  }

  for (const width of viewportWidths) {
    await page.setViewportSize({ width, height: 900 });
    for (const label of ["Start date", "End date"]) {
      const input = filters.getByLabel(label, { exact: true });
      await input.fill("2026-11-01");
      await input.blur();
      await expect(input).toBeVisible();
      await expect(input).not.toBeFocused();
      await expect(input).toHaveAccessibleName(label);
      const pickerButton = filters.getByRole("button", {
        name: `Choose ${label.toLowerCase()}`,
      });
      await expect(pickerButton).toBeVisible();
      const rect = await input.boundingBox();
      if (!rect) throw new Error(`${label} was not rendered at ${width}px.`);
      const buttonRect = await pickerButton.boundingBox();
      if (!buttonRect) throw new Error(`${label} calendar button was not rendered at ${width}px.`);
      expect(buttonRect.x).toBeGreaterThan(rect.x + rect.width - 40);

      await pickerButton.click();
      await expect(input).toBeFocused();
      if (nativePickerSupport.get(label)) {
        await expect(input).toHaveAttribute("data-native-picker-opened", "true");
      } else {
        await expect(input).toHaveAttribute("data-picker-fallback-clicked", "true");
      }
      await page.keyboard.press("Escape");
      await input.fill("2026-11-01");
      await expect(input).toHaveValue("2026-11-01");
      await input.focus();
      await expect(input).toHaveClass(/focus-visible:ring-2/);
      await page.mouse.move(rect.x + rect.width - 8, rect.y + rect.height / 2);
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth > window.innerWidth ||
          document.body.scrollWidth > window.innerWidth,
      );
      expect(overflow, `horizontal overflow at ${width}px`).toBe(false);
      measurements.push({ width, label, controlWidth: rect.width });

      if (screenshotDir && screenshotWidths.includes(width)) {
        const dateField = input.locator("xpath=..");
        await input.blur();
        await expect(input).not.toBeFocused();
        await dateField.screenshot({
          path: `${screenshotDir}/${label.toLowerCase().replaceAll(" ", "-")}-unfocused-${width}.png`,
        });
        await input.focus();
        await dateField.screenshot({
          path: `${screenshotDir}/${label.toLowerCase().replaceAll(" ", "-")}-focused-${width}.png`,
        });
      }
    }
  }

  for (const { width, label, controlWidth } of measurements) {
    expect(controlWidth, `${label} control width at ${width}px`).toBeGreaterThanOrEqual(152);
  }
}

test("date filter years fit at narrow widths with visible focus in Chromium and WebKit", async ({
  page,
}) => {
  await login(page);
  await verifyDateFilterLayout(page, "chromium");

  const storageState = await page.context().storageState();
  let webkitBrowser: Awaited<ReturnType<typeof webkit.launch>> | null = null;
  try {
    webkitBrowser = await webkit.launch();
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("Executable doesn't exist"))
      throw error;
    test.info().annotations.push({
      type: "browser-limit",
      description: "WebKit was not installed in this environment; Chromium checks still ran.",
    });
    return;
  }

  try {
    const context = await webkitBrowser.newContext({
      storageState,
      viewport: { width: 1280, height: 900 },
    });
    const webkitPage = await context.newPage();
    await webkitPage.goto(bakery);
    await expect(webkitPage).toHaveURL(bakery);
    await verifyDateFilterLayout(webkitPage, "webkit");
    await context.close();
  } finally {
    await webkitBrowser.close();
  }
});
