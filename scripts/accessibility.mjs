import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || undefined,
});
const url = process.argv[2] ?? "http://127.0.0.1:3000";
const failures = [];
try {
  for (const width of [320, 768, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 820 } });
    page.setDefaultTimeout(12000);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const focused = async (locator) =>
      assert.ok(await locator.evaluate((e) => e === document.activeElement));
    async function audit(view) {
      const issues = await page.evaluate(async () => {
        const result = await window.axe.run({
          runOnly: {
            type: "tag",
            values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
          },
        });
        return result.violations.map((v) => [
          v.id,
          v.nodes.map((n) => [n.target, n.failureSummary]).slice(0, 2),
        ]);
      });
      if (issues.length) failures.push({ width, view, issues });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        view + " overflow " + width,
      );
    }
    if (width === 320)
      await page.route("**/api/matches", (route) =>
        route.fulfill({ status: 503, body: "{}" }),
      );
    await page.goto(url);
    await page.addScriptTag({
      path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    });
    if (width === 320) {
      await button("Try again").waitFor();
      await audit("retry");
      await button("Try again").click();
      await page.unroute("**/api/matches");
    }
    await page.getByText("Connected", { exact: true }).waitFor();
    await button("Pause feed").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await audit("feed");
    if (width === 768) {
      await page.close();
      continue;
    }
    if (width === 1280) {
      await page.keyboard.press("Tab");
      await focused(page.getByRole("link", { name: "Skip to match" }));
      await page.keyboard.press("Enter");
      await focused(page.getByRole("main"));
    }
    await button("Pause feed").press("Enter");
    const first = page.locator(".play").first();
    const frozen = await first.innerText();
    const seq = await page.getByText(/^#\d+$/).innerText();
    await page.getByText(seq, { exact: true }).waitFor({ state: "detached" });
    assert.equal(await first.innerText(), frozen);
    await button("Resume feed").press("Space");
    const toggle = page.getByRole("checkbox");
    await toggle.press("Space");
    assert.equal(
      await page.locator(".hero [aria-live]").getAttribute("aria-live"),
      "off",
    );
    for (const name of ["Scorecard", "Fan chat", "Ask the match"]) {
      await button(name).press("Enter");
      await audit(name);
    }
    await button("Sign in to ask").press("Enter");
    await page.getByRole("dialog").waitFor();
    await button("Create account").press("Enter");
    await page.waitForFunction(() => document.activeElement?.name === "name");
    await audit("signup");
    await page.keyboard.press("Escape");
    await focused(button("Sign in to ask"));
    await page.close();
    console.log("Keyboard and layout passed", width);
  }
  console.log(JSON.stringify(failures, null, 2));
  assert.equal(failures.length, 0);
} finally {
  await browser.close();
}
