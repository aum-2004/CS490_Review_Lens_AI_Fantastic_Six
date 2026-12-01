import type { Page, Route } from "@playwright/test";

/** Answer stubs must leave S3-007's history GET on the real authenticated route. */
export async function interceptQuestionPosts(page: Page, handler: (route: Route) => unknown) {
  await page.route("**/api/analysis-targets/*/questions", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    await handler(route);
  });
}
