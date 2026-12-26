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
  REDIS_URL: process.env.TEST_REDIS_URL || "",
  REDIS_CHANNEL: schema,
  HUB_WORKERS: "1",
};
const password = randomUUID();
let browser;
const children = [];
const guestPort = env.REDIS_URL ? "3200" : "3199";
try {
  execFileSync(process.execPath, ["dist/server/seed-admin.js"], {
    windowsHide: true,
    env: {
      ...env,
      ADMIN_EMAIL: "admin@example.test",
      ADMIN_PASSWORD: password,
    },
  });
  for (const port of new Set([env.PORT, guestPort])) {
    const child = spawn(
      process.execPath,
      ["--import=./tests/groq-fixture.mjs", "dist/server/index.js"],
      {
        windowsHide: true,
        env: { ...env, PORT: port },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    children.push(child);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Hub startup timeout")),
        15000,
      );
      let log = "";
      child.stdout.on("data", (chunk) => {
        log += chunk;
        if (
          log.includes("Krikbuzz listening") &&
          (!env.REDIS_URL || log.includes("Redis subscribed"))
        ) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.once("exit", () => {
        clearTimeout(timer);
        reject(Error("Test server quit"));
      });
    });
  }
  console.log("Ready hubs", children.length);
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  page.setDefaultTimeout(8000);
  await page.goto("http://127.0.0.1:3199");
  await page.getByText("Connected", { exact: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const dialog = page.getByRole("dialog");
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  for (const action of ["register", "login", "admin"]) {
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    if (action === "register") {
      await button("Create account").click();
      await page.waitForFunction(() => document.activeElement?.name === "name");
      await dialog.getByLabel("Name").fill("Asha");
    }
    await dialog
      .getByLabel("Email")
      .fill(action === "admin" ? "admin@example.test" : "asha@example.test");
    await dialog.getByLabel("Password").fill(password);
    const endpoint = action === "register" ? "signup" : "login";
    const form = dialog.locator("form");
    assert.ok(
      await form.evaluate((el) => el.checkValidity()),
      action + " form invalid",
    );
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/auth/" + endpoint)),
      form
        .getByRole("button", {
          name: action === "register" ? "Create account" : "Sign in",
          exact: true,
        })
        .press("Enter"),
    ]);
    assert.equal(
      response.status(),
      200,
      action + " returned HTTP " + response.status(),
    );
    // A session change remounts the prediction form. Wait for that render
    // before interacting with a bucket or checking account privileges.
    await dialog.waitFor({ state: "hidden" });
    const account = page.getByRole("button", {
      name: action === "admin" ? "Match admin" : "Asha",
      exact: true,
    });
    await account.waitFor();
    console.log("Authenticated", action);
    if (action === "register") {
      const guest = await browser.newPage({
        viewport: { width: 1280, height: 960 },
      });
      await guest.goto("http://127.0.0.1:" + guestPort);
      await guest.getByText("Connected", { exact: true }).waitFor();
      const board = guest.getByRole("table", { name: "Live leaderboard" });
      await page.getByText("Connected", { exact: true }).waitFor();
      await page.locator(".play").first().waitFor();
      await page.getByRole("link", { name: "Predict & leaderboard" }).click();
      await page.getByRole("button", { name: "6-10", exact: true }).click();
      const [accepted] = await Promise.all([
        page.waitForResponse((response) =>
          response.url().endsWith("/demo/predictions"),
        ),
        page.getByRole("button", { name: "Lock prediction" }).click(),
      ]);
      assert.ok(accepted.ok(), "Prediction rejected: " + accepted.status());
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
      await page.getByText(/after .* overs?\b/).waitFor();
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
      // Advance the remaining innings in the isolated schema without waiting
      // for a full five-over game in CI.
      for (
        let step = 0;
        step < 60 && !(await page.locator(".recap-source").count());
        step++
      ) {
        await pool.query("UPDATE " + schema + ".matches SET next_due=now()");
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      for (const viewer of [page, guest]) {
        const recap = viewer.locator(".recaps details").first();
        await recap.getByText("AI recap", { exact: true }).waitFor();
        await recap.locator("summary").press("Enter");
        assert.equal(await recap.getByRole("listitem").count(), 3);
      }
      console.log("Both viewers received three AI highlights");
      // Pause only this disposable test match inside the last over of the chase.
      for (let i = 0; i < 65; i++) {
        const {
          rows: [m],
        } = await pool.query(
          "SELECT innings,state,overs_limit FROM " + schema + ".matches",
        );
        if (
          m.innings === 2 &&
          (m.state.end || m.state.legalBalls > (m.overs_limit - 1) * 6)
        )
          break;
        await pool.query("UPDATE " + schema + ".matches SET next_due=now()");
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      await pool.query(
        "UPDATE " +
          schema +
          ".matches SET next_due=now()+interval '120 seconds'",
      );
      await page
        .getByText(/Next game \d+/)
        .first()
        .waitFor();
      await page.getByRole("button", { name: "11+", exact: true }).click();
      await page.getByRole("button", { name: "Lock prediction" }).click();
      await page.getByText(/Pick saved · 11\+/).waitFor();
      await guest.close();
    }
    if (action === "login") {
      await page.getByText(/Pick saved · 11\+/).waitFor();
      console.log("Next-game opener restored after reload and login");
    }
    await account.click();
    if (action === "admin") {
      await button("Start or resume demo").click();
      await page.getByText("Simulator running.").waitFor();
    } else assert.equal(await button("Start or resume demo").count(), 0);
    await button("Sign out").click();
    await dialog.waitFor({ state: "hidden" });
    console.log(action, "passed");
    if (action === "register") await page.reload();
  }
} catch (error) {
  if (process.env.GITHUB_ACTIONS && error instanceof Error) {
    const location = error.stack?.match(/accounts\.mjs:(\d+)/)?.[1];
    const message = error.message.split("\n")[0].replaceAll("%", "%25");
    console.error(
      `::error file=scripts/accounts.mjs,line=${location ?? 1}::${message}`,
    );
  }
  throw error;
} finally {
  await browser?.close();
  for (const child of children)
    if (child.exitCode === null) {
      const done = once(child, "exit");
      child.kill();
      await done;
    }
  await pool.query("DROP SCHEMA " + schema + " CASCADE");
  await pool.end();
}
