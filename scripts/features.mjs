import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { Pool } from "pg";
import assert from "node:assert/strict";

if (!process.env.TEST_DATABASE_URL)
  throw Error("Set TEST_DATABASE_URL to an isolated test database");
const database = new URL(process.env.TEST_DATABASE_URL);
const pool = new Pool({ connectionString: database.href });
const schema = "features_" + randomUUID().replaceAll("-", "");
await pool.query("CREATE SCHEMA " + schema);
database.searchParams.set("options", "-c search_path=" + schema);
const port = Number(process.env.FEATURES_PORT ?? "3201");
const origin = "http://127.0.0.1:" + port;
const env = {
  ...process.env,
  HOST: "127.0.0.1",
  PORT: String(port),
  DATABASE_URL: database.href,
  JWT_SECRET: randomUUID(),
  GROQ_API_KEY: "",
  VAPID_PUBLIC_KEY: "",
  VAPID_PRIVATE_KEY: "",
  VAPID_SUBJECT: "",
  REDIS_URL: "",
  HUB_WORKERS: "1",
};
let browser;
let child;
try {
  child = spawn(process.execPath, ["dist/server/index.js"], {
    windowsHide: true,
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Server startup timeout")), 15000);
    let log = "";
    child.stdout.on("data", (chunk) => {
      log += chunk;
      if (log.includes("Krikbuzz listening")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("exit", () => {
      clearTimeout(timer);
      reject(Error("Test server quit during startup"));
    });
  });

  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => {
    const state = {
      permission: "default",
      recognition: null,
      recognitionStarts: 0,
      recognitionStops: 0,
      recognitionAborts: 0,
    };
    window.__featureState = state;
    class FakeNotification {
      static get permission() {
        return state.permission;
      }
      static async requestPermission() {
        state.permission = "granted";
        return state.permission;
      }
    }
    Object.defineProperty(window, "Notification", {
      configurable: true,
      writable: true,
      value: FakeNotification,
    });
    class FakeRecognition {
      constructor() {
        this.lang = "";
        this.continuous = false;
        this.interimResults = true;
        this.maxAlternatives = 1;
        this.onstart = null;
        this.onresult = null;
        this.onerror = null;
        this.onend = null;
        state.recognition = this;
      }
      start() {
        state.recognitionStarts++;
        setTimeout(() => this.onstart?.(), 0);
      }
      stop() {
        state.recognitionStops++;
      }
      abort() {
        state.recognitionAborts++;
      }
    }
    Object.defineProperty(window, "SpeechRecognition", {
      configurable: true,
      writable: true,
      value: FakeRecognition,
    });
  });

  await page.goto(origin);
  await page.getByText("Connected", { exact: true }).waitFor();
  await page.locator(".play").first().waitFor({ timeout: 12000 });
  await page.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return false;
    Object.defineProperty(ServiceWorkerRegistration.prototype, "pushManager", {
      configurable: true,
      get() {
        return {
          getSubscription: async () => window.__push.subscription,
          subscribe: async (options) => {
            window.__push.subscribes++;
            window.__push.keyLength = options.applicationServerKey?.byteLength;
            const subscription = {
              endpoint: "https://fcm.googleapis.com/fcm/send/features-device",
              options: { applicationServerKey: options.applicationServerKey },
              toJSON() {
                return {
                  endpoint: this.endpoint,
                  expirationTime: null,
                  keys: {
                    p256dh: "a".repeat(40),
                    auth: "b".repeat(12),
                  },
                };
              },
              unsubscribe: async () => {
                window.__push.subscription = null;
                return true;
              },
            };
            window.__push.subscription = subscription;
            return subscription;
          },
        };
      },
    });
    window.__push = { subscription: null, subscribes: 0, keyLength: 0 };
    return true;
  });

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Create account" }).click();
  await page.waitForFunction(() => document.activeElement?.name === "name");
  await dialog.getByLabel("Name").fill("Asha");
  await dialog.getByLabel("Email").fill("features@example.test");
  await dialog.getByLabel("Password").fill("correct-horse-battery");
  const [signup] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/auth/signup") &&
        response.request().method() === "POST",
    ),
    dialog
      .getByRole("button", { name: "Create account", exact: true })
      .press("Enter"),
  ]);
  assert.equal(signup.status(), 200);
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Asha", exact: true }).waitFor();

  // Push toggle: enable, persist subscription, disable, then honor denied permission.
  const toggle = page.locator(".push-toggle");
  await toggle.waitFor();
  await page.waitForFunction(() => {
    const button = document.querySelector(".push-toggle");
    return button && !button.disabled && button.getAttribute("aria-pressed") === "false";
  });
  assert.match(await toggle.innerText(), /Wicket alerts[\s\S]*Off/);
  const [subscribed] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/push/subscribe") &&
        response.request().method() === "POST",
    ),
    toggle.click(),
  ]);
  assert.equal(subscribed.status(), 200);
  await page.waitForFunction(
    () =>
      document.querySelector(".push-toggle")?.getAttribute("aria-pressed") ===
      "true",
  );
  await page.getByText("Wicket alerts are on for this device.").waitFor();
  assert.match(await toggle.innerText(), /Wicket alerts[\s\S]*On/);
  const pushState = await page.evaluate(() => window.__push);
  assert.equal(pushState.subscribes, 1);
  assert.equal(pushState.keyLength, 65);
  const rows = (
    await pool.query(
      `SELECT s.endpoint,s.match_id,s.p256dh,s.auth,u.email
       FROM ${schema}.push_subscriptions s JOIN ${schema}.users u ON u.id=s.user_id`,
    )
  ).rows;
  assert.deepEqual(rows, [
    {
      endpoint: "https://fcm.googleapis.com/fcm/send/features-device",
      match_id: "demo",
      p256dh: "a".repeat(40),
      auth: "b".repeat(12),
      email: "features@example.test",
    },
  ]);

  const [unsubscribed] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/push/subscribe") &&
        response.request().method() === "DELETE",
    ),
    toggle.click(),
  ]);
  assert.equal(unsubscribed.status(), 200);
  await page.getByText("Wicket alerts are off for this device.").waitFor();
  assert.equal(await toggle.getAttribute("aria-pressed"), "false");
  assert.equal(
    (
      await pool.query(
        `SELECT count(*)::int AS count FROM ${schema}.push_subscriptions`,
      )
    ).rows[0].count,
    0,
  );
  assert.equal(await page.evaluate(() => window.__push.subscription), null);

  await page.evaluate(() => {
    window.__featureState.permission = "denied";
  });
  await toggle.click();
  await page.getByText(/Notifications are blocked/).waitFor();
  assert.equal(await toggle.getAttribute("aria-pressed"), "false");
  assert.equal(await page.evaluate(() => window.__push.subscribes), 1);
  console.log("Push subscription toggle and cleanup passed");

  // Voice Ask: interim transcript, final auto-submit, manual stop and denied mic.
  await page
    .getByRole("button", { name: "Ask the match", exact: true })
    .click();
  const question = page.getByRole("textbox", { name: "Question" });
  await question.waitFor();
  const mic = page.getByRole("button", { name: "Voice input", exact: true });
  assert.equal(await mic.getAttribute("aria-pressed"), "false");
  await mic.click();
  await page.getByText("Listening now. Speak your question.").waitFor();
  assert.equal(await mic.getAttribute("aria-pressed"), "true");
  await page.evaluate(() => {
    const recognition = window.__featureState.recognition;
    const result = Object.assign([{ transcript: "what is the sco" }], {
      isFinal: false,
    });
    recognition.onresult({
      resultIndex: 0,
      results: Object.assign([result], { length: 1 }),
    });
  });
  await page.getByText("Listening… what is the sco").waitFor();
  assert.equal(await question.inputValue(), "what is the sco");
  await page.evaluate(() => {
    const recognition = window.__featureState.recognition;
    const result = Object.assign([{ transcript: "What is the score?" }], {
      isFinal: true,
    });
    recognition.onresult({
      resultIndex: 0,
      results: Object.assign([result], { length: 1 }),
    });
  });
  await page.getByText("Heard: What is the score?").waitFor();
  const answer = page.locator(".answer");
  await answer.waitFor();
  await answer.getByText(/after .* overs?\b/).waitFor();
  assert.equal(await answer.locator("b").innerText(), "What is the score?");
  await page.waitForFunction(
    () =>
      document.querySelector(".voice")?.getAttribute("aria-pressed") === "false",
  );
  assert.equal(await question.inputValue(), "");
  assert.equal(await page.evaluate(() => window.__featureState.recognitionStops), 1);

  await mic.click();
  await page.getByText("Listening now. Speak your question.").waitFor();
  await page.evaluate(() => {
    const recognition = window.__featureState.recognition;
    const result = Object.assign([{ transcript: "who is the top" }], {
      isFinal: false,
    });
    recognition.onresult({
      resultIndex: 0,
      results: Object.assign([result], { length: 1 }),
    });
  });
  await page.getByText("Listening… who is the top").waitFor();
  await mic.click();
  await page
    .getByText("Voice input stopped. Review your question or tap Ask.")
    .waitFor();
  assert.equal(await mic.getAttribute("aria-pressed"), "false");
  assert.equal(await question.inputValue(), "who is the top");

  await mic.click();
  await page.getByText("Listening now. Speak your question.").waitFor();
  await page.evaluate(() => {
    window.__featureState.recognition.onerror({ error: "not-allowed" });
  });
  await page.getByText(/Microphone permission was blocked/).waitFor();
  assert.equal(await mic.getAttribute("aria-pressed"), "false");
  const voiceState = await page.evaluate(() => window.__featureState);
  assert.equal(voiceState.recognitionStarts, 3);
  assert.equal(voiceState.recognitionAborts, 1);
  assert.equal(voiceState.recognitionStops, 2);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  console.log("Voice Ask interim, submit, stop and error states passed");
} finally {
  await browser?.close();
  if (child && child.exitCode === null) {
    const exited = once(child, "exit");
    child.kill();
    await exited;
  }
  await pool.query("DROP SCHEMA " + schema + " CASCADE");
  await pool.end();
}
