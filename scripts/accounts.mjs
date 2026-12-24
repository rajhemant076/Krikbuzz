import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { Pool } from "pg";
import assert from "node:assert/strict";
if (!process.env.TEST_DATABASE_URL) throw Error("Set TEST_DATABASE_URL");
const database = new URL(process.env.TEST_DATABASE_URL);
const pool = new Pool({ connectionString: database.href });
const schema = "accounts_" + randomUUID().replaceAll("-", "");
await pool.query("CREATE SCHEMA " + schema);
database.searchParams.set("options", "-c search_path=" + schema);
const env = {
  ...process.env,
  HOST: "127.0.0.1",
  PORT: "3199",
  DATABASE_URL: database.href,
  JWT_SECRET: randomUUID(),
  GROQ_API_KEY: "fixture-only",
};
const password = randomUUID();
let browser, child;
try {
  execFileSync(process.execPath, ["dist/server/seed-admin.js"], {
    windowsHide: true,
    env: {
      ...env,
      ADMIN_EMAIL: "admin@example.test",
      ADMIN_PASSWORD: password,
    },
  });
  child = spawn(
    process.execPath,
    ["--import=./tests/groq-fixture.mjs", "dist/server/index.js"],
    {
      windowsHide: true,
      env,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  await Promise.race([
    once(child.stdout, "data"),
    once(child, "exit").then(() => {
      throw Error("Test server quit");
    }),
  ]);
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  page.setDefaultTimeout(8000);
  await page.goto("http://127.0.0.1:3199");
  const dialog = page.getByRole("dialog");
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  for (const action of ["register", "login", "admin"]) {
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    if (action === "register") {
      await button("Create account").click();
      await dialog.getByLabel("Name").fill("Asha");
    }
    await dialog
      .getByLabel("Email")
      .fill(action === "admin" ? "admin@example.test" : "asha@example.test");
    await dialog.getByLabel("Password").fill(password);
    await button(action === "register" ? "Create account" : "Sign in").click();
    if (action === "register") {
      const guest = await browser.newPage({
        viewport: { width: 1280, height: 960 },
      });
      await guest.goto("http://127.0.0.1:3199");
      await guest.getByText("Connected", { exact: true }).waitFor();
      const board = guest.getByRole("table", { name: "Live leaderboard" });
      await page.getByRole("button", { name: "6-10", exact: true }).click();
      await page.getByRole("button", { name: "Lock prediction" }).click();
      await page.getByText(/Pick saved/).waitFor();
      await board.getByText("Asha").waitFor();
      assert.equal(await guest.locator(".receipt").count(), 0);
      await page.screenshot({ path: "test-results/pick.png", fullPage: true });
      await page.getByText(/runs scored/).waitFor({ timeout: 60000 });
      const {
        rows: [pick],
      } = await pool.query("SELECT * FROM " + schema + ".predictions");
      assert.equal(pick.state, "scored");
      assert.equal(
        pick.points,
        pick.actual_runs >= 6 && pick.actual_runs <= 10 ? 10 : 3,
      );
      await board
        .getByRole("cell", { name: String(pick.points), exact: true })
        .waitFor();
      await guest.screenshot({
        path: "test-results/leaderboard.png",
        fullPage: true,
      });
      await page.locator(".comment small").first().waitFor();
      for (const p of [page, guest])
        await p.getByRole("button", { name: "Fan chat", exact: true }).click();
      const message = page.getByRole("textbox", { name: "Message" });
      await message.fill("Nice game!");
      await page.getByRole("button", { name: "Send" }).click();
      await guest.getByText("Nice game!").waitFor();
      await message.fill("Unsafe fixture");
      await page.getByRole("button", { name: "Send" }).click();
      await page.getByText(/keep the conversation respectful/).waitFor();
      assert.equal(await guest.getByText("Unsafe fixture").count(), 0);
      await guest.reload();
      await guest
        .getByRole("button", { name: "Fan chat", exact: true })
        .click();
      await guest.getByText("Nice game!").waitFor();
      await page
        .getByRole("button", { name: "Ask the match", exact: true })
        .click();
      await page
        .getByRole("textbox", { name: "Question" })
        .fill("What is the score?");
      await page.getByRole("button", { name: "Ask", exact: true }).click();
      await page.getByText(/after .* overs/).waitFor();
      await page.screenshot({ path: "test-results/ask.png", fullPage: true });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      console.log(
        "Commentary, two-browser chat, moderation, history and Ask passed",
      );
      console.log(
        "Shared leaderboard passed",
        pick.actual_runs,
        "runs",
        pick.points,
        "points",
      );
      await guest.close();
    }
    await page
      .getByRole("button", {
        name: action === "admin" ? "Match admin" : "Asha",
        exact: true,
      })
      .click();
    if (action === "admin") {
      await button("Start or resume demo").click();
      await page.getByText("Simulator running.").waitFor();
    } else assert.equal(await button("Start or resume demo").count(), 0);
    await button("Sign out").click();
    await dialog.waitFor({ state: "hidden" });
    console.log(action, "passed");
  }
} finally {
  await browser?.close();
  if (child && child.exitCode === null) {
    const done = once(child, "exit");
    child.kill();
    await done;
  }
  await pool.query("DROP SCHEMA " + schema + " CASCADE");
  await pool.end();
}
