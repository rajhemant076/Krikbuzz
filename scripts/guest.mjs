import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const url = new URL(process.argv[2] || "http://127.0.0.1:3000");
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || undefined,
});
try {
  for (const width of [360, 1280]) {
    const context = await browser.newContext({
      serviceWorkers: "block",
      viewport: { width, height: 800 },
    });
    await context.route("**/*", (route) => {
      const req = route.request();
      return req.method() === "GET" && new URL(req.url()).origin === url.origin
        ? route.continue()
        : route.abort();
    });
    const page = await context.newPage();
    await page.goto(url.href);
    await page.getByText("Connected", { exact: true }).waitFor();
    const seq = await page.getByText(/^#\d+$/).innerText();
    await page
      .getByText(seq, { exact: true })
      .waitFor({ state: "detached", timeout: 12000 });
    await page.getByRole("button", { name: "Scorecard" }).press("Enter");
    await page.getByText("Legal deliveries").waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.addScriptTag({
      path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    });
    const issues = await page.evaluate(async () =>
      (
        await window.axe.run({
          runOnly: {
            type: "tag",
            values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
          },
        })
      ).violations.map((v) => v.id),
    );
    assert.deepEqual(issues, []);
    console.log(
      url.origin,
      width,
      "guest score advanced from",
      seq,
      "and passed scorecard keyboard, width and axe checks",
    );
    await context.close();
  }
} finally {
  await browser.close();
}
