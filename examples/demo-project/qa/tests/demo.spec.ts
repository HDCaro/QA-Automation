import { test, expect } from "qa-automation/test";

test("external project uses the central Playwright package", async ({ page }) => {
    await page.setContent("<h1>External QA Project</h1>");
    await expect(page.getByRole("heading", { name: "External QA Project" })).toBeVisible();
});
