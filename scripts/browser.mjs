import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || undefined,
});
try {
  for (const width of [360, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("http://127.0.0.1:3000");
    await page
      .getByText("Connected", { exact: true })
      .waitFor({ timeout: 8000 });
    await page.locator(".play").first().waitFor({ timeout: 8000 });
    const seq = await page.getByText(/^#\d+$/).innerText();
    await page
      .getByText(seq, { exact: true })
      .waitFor({ state: "detached", timeout: 6000 });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: "test-results/" + width + ".png",
      fullPage: true,
    });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.getByRole("button", { name: "Scorecard" }).click();
    await page.getByText("Legal deliveries").waitFor();
    await page
      .getByRole("button", { name: "How the demo works" })
      .press("Enter");
    await page.getByText(/automatic ball simulator/).waitFor();
    await page.getByRole("button", { name: "Sign in" }).click();
    const form = page.getByRole("dialog");
    await form.getByRole("button", { name: "Create account" }).click();
    await form.getByLabel("Name").fill("Asha");
    await form.getByLabel("Email").fill("asha@example.test");
    await form.getByLabel("Password").fill("short");
    await form.getByRole("button", { name: "Create account" }).click();
    assert.equal(
      await form
        .getByLabel("Password")
        .evaluate((input) => input.validity.tooShort),
      true,
    );
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
    console.log("Browser passed at", width);
    await page.close();
  }
} finally {
  await browser.close();
}
