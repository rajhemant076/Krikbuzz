import { WebSocket } from "ws";
import { parseArgs } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { mkdir, writeFile, rename } from "node:fs/promises";
import assert from "node:assert/strict";
import { diagnostics, pathSpread } from "./timing.mjs";
const { values: opts } = parseArgs({
  options: {
    url: { type: "string" },
    clients: { type: "string", default: "50" },
    balls: { type: "string", default: "100" },
    revision: { type: "string", default: "unspecified" },
    dual: { type: "boolean", default: false },
    timing: { type: "boolean", default: false },
  },
});
const base = new URL(opts.url);
const n = Number(opts.clients),
  length = Number(opts.balls);
assert.ok(
  Number.isInteger(n) &&
    n >= 2 &&
    n <= 50 &&
    Number.isInteger(length) &&
    length > 0,
);
const started = new Date().toISOString();
const runId = started.replaceAll(":", "-") + "-" + process.pid;
let completedReport;
const recaps = new Map();
const failures = [],
  probes = [],
  samples = [],
  clients = [],
  recoveries = [];
async function get(path) {
  const res = await fetch(new URL(path, base), {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(res.status, 200, path);
  return res.json();
}
async function head() {
  return (await get("/api/matches")).find((m) => m.id === "demo").lastSeq;
}
async function calibrate() {
  for (let i = 0; i < 7; i++) {
    const start = Date.now();
    const res = await fetch(new URL("/api/health?t=" + start, base), {
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    const end = Date.now();
    assert.ok(
      res.ok && res.headers.has("x-server-time-ms"),
      "Timing header unavailable",
    );
    const stamp = Number(res.headers.get("x-server-time-ms"));
    await res.text();
    probes.push({
      start,
      end,
      stamp,
      low: stamp - end - 1,
      high: stamp - start + 1,
    });
  }
}
async function until(done, timeout = 20000) {
  const end = Date.now() + timeout;
  while (!done()) {
    if (failures.length) throw Error(failures[0]);
    if (Date.now() > end) throw Error("Timed out waiting for clients");
    await sleep(30);
  }
}
let warming = true;
const setupErrors = [];
const stalls = [];
const pulses = [];
let lastTick = performance.now();
const watchdog = setInterval(() => {
  const now = performance.now();
  const delay = Math.round(now - lastTick - 50);
  if (delay >= 25) stalls.push({ at: Date.now(), delay });
  lastTick = now;
}, 50);
watchdog.unref();
function open(c) {
  const resume = c.seq;
  const url = new URL("/ws?matchId=demo&since=" + resume, base);
  url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  const ws = (c.ws = new WebSocket(url, {
    handshakeTimeout: 30000,
    headers: opts.timing ? { "X-Delivery-Timing": "1" } : {},
  }));
  c.ready = false;
  ws.on("upgrade", (res) => {
    c.transport = res.socket;
    c.decoded = 0;
    c.hub = res.headers["x-hub-id"];
    if (opts.dual && (!c.hub || res.headers["x-fanout"] !== "redis"))
      failures.push("Hub not connected to Redis");
    c.boundary = Number(res.headers["x-replay-through"]);
    if (!Number.isSafeInteger(c.boundary) || c.boundary < resume)
      failures.push("Invalid replay boundary");
  });
  ws.on("open", () => {
    c.ready = true;
  });
  ws.on("ping", (data) => {
    if (!opts.timing || c.ws !== ws) return;
    const match = /^demo:(\d+)$/.exec(data.toString());
    if (match) pulses.push({ id: c.id, seq: Number(match[1]), at: Date.now() });
  });
  ws.on("error", (err) => {
    if (c.ws === ws)
      (warming ? setupErrors : failures).push(
        "Client " + c.id + " " + (err.message || err.code),
      );
  });
  ws.on("close", () => {
    if (c.ws !== ws) return;
    c.ready = false;
    if (warming && ++c.attempts <= 3) {
      setupErrors.push("Retrying handshake for " + c.id);
      setTimeout(() => {
        if (warming && c.ws === ws) open(c);
      }, 1000);
    } else failures.push("Unexpected disconnect " + c.id);
  });
  ws.on("message", (frame) => {
    const received = Date.now();
    if (c.ws !== ws) return;
    c.decoded += frame.length;
    try {
      const b = JSON.parse(frame.toString());
      if (
        opts.dual &&
        b.type === "innings_summary" &&
        b.source === "ai" &&
        b.through > baseline &&
        b.through <= end
      ) {
        assert.equal(new Set(b.highlights).size, 3);
        const entry = recaps.get(b.through) ?? {
          text: JSON.stringify(b),
          clients: new Set(),
        };
        assert.equal(entry.text, JSON.stringify(b));
        entry.clients.add(c.id);
        recaps.set(b.through, entry);
      }
      if (b.type !== "ball") return;
      assert.equal(
        b.seq,
        c.seq + 1,
        "Sequence mismatch at client " +
          c.id +
          " expecting " +
          (c.seq + 1) +
          " received " +
          b.seq,
      );
      assert.ok(Number.isSafeInteger(b.createdAtMs));
      c.seq = b.seq;
      samples.push({
        id: c.id,
        seq: b.seq,
        created: b.createdAtMs,
        received,
        ...(opts.timing
          ? {
              hub: c.hub,
              timing: b.timing,
              bytesRead: c.transport.bytesRead,
              decoded: c.decoded,
              deflate: ws.extensions.includes("permessage-deflate"),
            }
          : {}),
        replay: b.seq <= c.boundary,
      });
    } catch (e) {
      failures.push(e.message);
    }
  });
}
function close(c) {
  const ws = c.ws;
  c.ws = null;
  ws?.terminate();
}
let baseline, end, finish;
try {
  await calibrate();
  const initial = await head();
  for (let i = 0; i < n; i++) {
    const c = { id: i + 1, seq: initial, attempts: 0 };
    clients.push(c);
    open(c);
    // Ramp up TLS handshakes before establishing the common measurement window.
    await sleep(200);
  }
  await until(
    () => clients.every((c) => c.ready && c.seq >= c.boundary),
    90000,
  );
  warming = false;
  const hubs = Object.values(Object.groupBy(clients, (c) => c.hub)).map(
    (group) => group.length,
  );
  if (opts.dual)
    assert.equal(hubs.length, 2, "Expected clients on two distinct Redis hubs");
  baseline = Math.max(...clients.map((c) => c.seq));
  end = baseline + length;
  console.log(
    "Connected",
    n,
    "clients. Measuring",
    baseline + 1,
    "through",
    end,
  );
  for (let target = baseline; target < end;) {
    target = Math.min(target + 10, end);
    await until(() => clients.every((c) => c.seq >= target), 40000);
    console.log("All clients reached", target);
  }
  const subset = clients.slice(0, Math.max(1, Math.floor(n / 5)));
  for (const c of subset) {
    close(c);
    recoveries.push({ id: c.id, since: c.seq });
  }
  await until(() => clients.at(-1).seq >= end + 5, 25000);
  const before = await head();
  for (const c of subset) {
    const record = recoveries[c.id - 1];
    record.started = Date.now();
    open(c);
    await sleep(40);
  }
  await until(() => subset.every((c) => c.ready && c.seq >= c.boundary));
  for (const c of subset) {
    const record = recoveries[c.id - 1];
    record.through = c.boundary;
    assert.ok(record.through >= before && record.through - record.since >= 5);
    record.durationMs =
      samples.find((s) => s.id === c.id && s.seq === record.through).received -
      record.started;
  }
  finish = Math.max(...subset.map((c) => c.boundary)) + 10;
  await until(() => clients.every((c) => c.seq >= finish), 40000);
  for (const c of clients) close(c);
  await calibrate();
  const { balls } = await get("/api/matches/demo/balls?since=" + baseline);
  assert.ok(balls.length >= finish - baseline);
  const measured = samples.filter((s) => s.seq > baseline && s.seq <= finish);
  for (const s of measured) {
    const persisted = balls[s.seq - baseline - 1];
    assert.equal(persisted.seq, s.seq);
    assert.equal(persisted.createdAtMs, s.created);
  }
  assert.equal(measured.length, n * (finish - baseline));
  assert.equal(
    measured.filter((s) => s.seq <= end && !s.replay).length,
    n * length,
  );
  assert.equal(
    measured.filter((s) => s.replay).length,
    recoveries.reduce((sum, r) => sum + r.through - r.since, 0),
  );
  assert.deepEqual(failures, []);
  const low = Math.max(...probes.map((p) => p.low)),
    high = Math.min(...probes.map((p) => p.high));
  assert.ok(low <= high, "Clock changed during test");
  const live = measured.filter((s) => !s.replay);
  const upper = live
    .map((s) => s.received - s.created + high)
    .sort((a, b) => a - b);
  assert.ok(upper[0] >= 0, "Clock calibration invalid");
  const percentile = (p) => upper[Math.ceil(p * upper.length) - 1];
  const report = {
    started,
    ended: new Date().toISOString(),
    origin: base.origin,
    revision: opts.revision,
    clients: n,
    hubs,
    sharedAiRecaps: [...recaps.values()].filter((e) => e.clients.size === n)
      .length,
    setupErrors,
    baseline,
    steadyBalls: length,
    steadyPairs: n * length,
    finish,
    livePairs: live.length,
    replayed: measured.length - live.length,
    reconnects: recoveries.length,
    clockOffsetBoundsMs: [low, high],
    latencyUpperMs: {
      p50: percentile(0.5),
      p95: percentile(0.95),
      p99: percentile(0.99),
      max: upper.at(-1),
    },
    lateOrUncertain: upper.filter((x) => x >= 1000).length,
    worstReplayMs: Math.max(...recoveries.map((r) => r.durationMs)),
    sequenceErrors: 0,
    ...(opts.timing
      ? {
          diagnostics: diagnostics(live, [low, high], stalls),
          steadyPaths: pathSpread(live, baseline, length, n, high),
        }
      : {}),
  };
  console.log(JSON.stringify(report, null, 2));
  completedReport = report;
  assert.equal(
    report.lateOrUncertain,
    0,
    "Cannot certify every live pair below 1s",
  );
  if (opts.dual)
    assert.ok(
      report.sharedAiRecaps > 0,
      "No common AI recap with three highlights",
    );
} finally {
  clearInterval(watchdog);
  clients.forEach(close);
  await mkdir("test-results", { recursive: true });
  const raw = {
    started,
    stalls,
    pulses,
    revision: opts.revision,
    probes,
    recoveries,
    samples,
    failures,
    setupErrors,
  };
  if (!completedReport) {
    await writeFile(
      "test-results/incomplete-" + runId + ".json",
      JSON.stringify(raw),
    );
  } else {
    // A timeout cannot replace either half of the previous completed run.
    // Publish the authoritative bundle in one filesystem operation.
    const tmp = "test-results/" + runId + ".tmp";
    await writeFile(tmp, JSON.stringify({ report: completedReport, raw }));
    await rename(tmp, "test-results/evidence.json");
    await writeFile("test-results/measurements.json", JSON.stringify(raw));
    await writeFile(
      "test-results/report.json",
      JSON.stringify(completedReport, null, 2) + "\n",
    );
  }
}
