import { test, expect } from "qa-automation/test";

test("runs browser interactions and assertions", async ({ page }) => {
    await page.setContent(`
        <h1>QA Automation</h1>
        <button onclick="document.getElementById('result').textContent='PASS'">Run test</button>
        <p id="result">Pending</p>
    `);
    await expect(page.getByRole("heading", { name: "QA Automation" })).toBeVisible();
    await page.getByRole("button", { name: "Run test" }).click();
    await expect(page.locator("#result")).toHaveText("PASS");
});

test("blocks non-loopback browser HTTP traffic in offline mode", async ({ page }) => {
    await expect(page.goto("https://qa-automation.invalid/")).rejects.toThrow(/ERR_BLOCKED_BY_CLIENT/);
});
