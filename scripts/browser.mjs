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
    await page.goto(process.argv[2] ?? "http://127.0.0.1:3000");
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
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const form = page.getByRole("dialog");
    await form.getByRole("button", { name: "Create account" }).click();
    // The dialog moves focus on the next animation frame. Wait for it
    // before typing so it cannot interrupt the password edit.
    await page.waitForFunction(() => document.activeElement?.name === "name");
    await form.getByLabel("Name").fill("Asha");
    await form.getByLabel("Email").fill("asha@example.test");
    const password = form.getByLabel("Password");
    await password.pressSequentially("short");
    assert.equal(await password.inputValue(), "short");
    assert.ok(await password.evaluate((input) => input.validity.tooShort));
    await form.getByRole("button", { name: "Create account" }).click();
    assert.equal(
      await form
        .getByLabel("Password")
        .evaluate((input) => input.validity.tooShort),
      true,
    );
    await page.keyboard.press("Escape");
    if (width === 360) {
      await page.context().setOffline(true);
      await page.getByText(/Last saved score/).waitFor({ timeout: 5000 });
      const cursor = Number(
        (await page.getByText(/^#\d+$/).innerText()).slice(1),
      );
      await new Promise((resolve) => setTimeout(resolve, 5000));
      const resumed = page.waitForEvent("websocket", { timeout: 10000 });
      await page.context().setOffline(false);
      const ws = await resumed;
      assert.equal(new URL(ws.url()).searchParams.get("since"), String(cursor));
      await page
        .getByText("Connected", { exact: true })
        .waitFor({ timeout: 10000 });
      assert.ok(
        Number((await page.getByText(/^#\d+$/).innerText()).slice(1)) >=
          cursor + 2,
      );
      console.log("Offline recovery passed from", cursor);
    }
    assert.deepEqual(errors, []);
    console.log("Browser passed at", width);
    await page.close();
  }
} finally {
  await browser.close();
}
