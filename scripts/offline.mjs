import { chromium } from "playwright";
import { mkdtemp, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const url = new URL(process.argv[2] ?? "http://127.0.0.1:3000");
const profile = await mkdtemp(join(tmpdir(), "krikbuzz-offline-"));
const launch = (offline) =>
  chromium.launchPersistentContext(profile, {
    channel: process.env.BROWSER_CHANNEL || undefined,
    viewport: { width: 360, height: 800 },
    offline,
  });
const key = "krikbuzz:demo:v1";
let context;
try {
  context = await launch(false);
  const online = await context.newPage();
  await online.goto(url.href);
  await online.getByText("Connected", { exact: true }).waitFor();
  await online.getByText("Offline scorecard enabled").waitFor();
  await online.waitForFunction(
    () => navigator.serviceWorker.controller !== null,
  );
  await online.locator(".play").first().waitFor();
  const manifest = await online.evaluate(async () =>
    (await fetch(document.querySelector('link[rel="manifest"]').href)).json(),
  );
  assert.equal(manifest.display, "standalone");
  assert.deepEqual(
    manifest.icons.slice(0, 2).map((i) => i.sizes),
    ["192x192", "512x512"],
  );
  const paths = await online.evaluate(async () =>
    (
      await Promise.all(
        (await caches.keys()).map(async (n) =>
          (await (await caches.open(n)).keys()).map(
            (r) => new URL(r.url).pathname,
          ),
        ),
      )
    ).flat(),
  );
  assert.ok(paths.includes("/index.html") && paths.includes("/icon-512.png"));
  assert.ok(paths.every((p) => !p.startsWith("/api") && !p.startsWith("/ws")));
  await context.setOffline(true);
  await online.getByText(/Last saved score/).waitFor();
  const snapshot = await online.evaluate(
    (k) => JSON.parse(localStorage.getItem(k)),
    key,
  );
  assert.deepEqual(Object.keys(snapshot).sort(), ["balls", "match"]);
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /"(token|password|email|messages|picks)"\s*:/,
  );
  await context.close();
  // Cold launch in a new browser process with the same disk profile.
  context = await launch(true);
  const page = await context.newPage();
  await page.goto(url.href);
  await page.getByText(/Offline · Last saved score/).waitFor();
  const score = snapshot.match;
  assert.equal(
    await page.locator(".hero strong").innerText(),
    score.runs + "/" + score.wickets,
  );
  assert.equal(
    await page
      .getByText("Legal deliveries", { exact: true })
      .locator("..")
      .locator("dd")
      .innerText(),
    String(score.legalBalls),
  );
  assert.equal(await page.getByText(/^#\d+$/).innerText(), "#" + score.lastSeq);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await page.waitForTimeout(3200);
  const opened = page.waitForEvent("websocket", { timeout: 20000 });
  await context.setOffline(false);
  const socket = await opened;
  assert.equal(
    new URL(socket.url()).searchParams.get("since"),
    String(score.lastSeq),
  );
  await page.getByText("Connected", { exact: true }).waitFor();
  await page.waitForFunction(
    ([k, last]) => JSON.parse(localStorage.getItem(k)).match.lastSeq > last,
    [key, score.lastSeq],
  );
  console.log(
    "Cold offline launch and ordered resume passed from",
    score.lastSeq,
    "at",
    url.origin,
  );
} finally {
  await context?.close();
  if (dirname(profile) === tmpdir())
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
