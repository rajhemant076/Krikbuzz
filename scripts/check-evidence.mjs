import assert from "node:assert/strict";
import { diagnostics, pathSpread } from "./timing.mjs";
import { readFileSync, existsSync } from "node:fs";

const prefix = process.argv[2];
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const bundle = prefix?.endsWith(".json")
  ? prefix
  : !prefix && existsSync("test-results/evidence.json")
    ? "test-results/evidence.json"
    : undefined;
const { report, raw } = bundle
  ? read(bundle)
  : {
      report: read(prefix ? prefix + ".json" : "test-results/report.json"),
      raw: read(
        prefix ? prefix + "-raw.json" : "test-results/measurements.json",
      ),
    };
assert.ok(
  report && raw,
  "Expected a complete evidence bundle or a legacy pair prefix",
);
assert.equal(
  report.started,
  raw.started,
  "Mixed benchmark runs. Provide a matched pair or rerun npm run test:live.",
);
if (raw.revision)
  assert.equal(report.revision, raw.revision, "Evidence revisions differ");
assert.deepEqual(raw.failures, []);
assert.deepEqual(report.setupErrors, raw.setupErrors);
assert.equal(report.clients, 50);
assert.equal(report.steadyBalls, 100);
assert.equal(report.steadyPairs, 5000);
assert.equal(raw.probes.length, 14);
const low = Math.max(...raw.probes.map((p) => p.stamp - p.end - 1));
const high = Math.min(...raw.probes.map((p) => p.stamp - p.start + 1));
assert.ok(low <= high);
assert.deepEqual(report.clockOffsetBoundsMs, [low, high]);
const times = [];
const created = new Map();
const replays = new Map(raw.recoveries.map((r) => [r.id, r]));
assert.equal(replays.size, 10);
assert.equal(report.reconnects, 10);
let replayed = 0;
let slowest = 0;
for (let id = 1; id <= 50; id++) {
  const range = raw.samples.filter(
    (s) => s.id === id && s.seq > report.baseline && s.seq <= report.finish,
  );
  assert.equal(range.length, report.finish - report.baseline);
  const r = replays.get(id);
  if (r) {
    assert.ok(r.since >= report.baseline + 100);
    assert.ok(r.through >= r.since + 5);
    assert.ok(report.finish >= r.through + 10);
    const duration =
      range[r.through - report.baseline - 1].received - r.started;
    assert.equal(duration, r.durationMs);
    slowest = Math.max(slowest, duration);
  }
  for (const [i, s] of range.entries()) {
    assert.equal(s.seq, report.baseline + i + 1);
    if (!created.has(s.seq)) created.set(s.seq, s.created);
    assert.equal(s.created, created.get(s.seq));
    assert.equal(s.replay, !!r && s.seq > r.since && s.seq <= r.through);
    if (s.replay) replayed++;
    else times.push(s.received - s.created + high);
  }
}
times.sort((a, b) => a - b);
assert.equal(report.replayed, replayed);
assert.equal(report.worstReplayMs, slowest);
assert.equal(report.livePairs, times.length);
assert.equal(report.sequenceErrors, 0);
const late = times.filter((ms) => ms >= 1000).length;
assert.equal(report.lateOrUncertain, late);
assert.ok(times[0] >= 0);
const p = (q) => times[Math.ceil(times.length * q) - 1];
assert.deepEqual(report.latencyUpperMs, {
  p50: p(0.5),
  p95: p(0.95),
  p99: p(0.99),
  max: p(1),
});
if (report.diagnostics) {
  const live = raw.samples.filter(
    (s) => s.seq > report.baseline && s.seq <= report.finish && !s.replay,
  );
  assert.deepEqual(
    diagnostics(live, [low, high], raw.stalls),
    report.diagnostics,
  );
  if (report.steadyPaths)
    assert.deepEqual(
      pathSpread(
        live,
        report.baseline,
        report.steadyBalls,
        report.clients,
        high,
      ),
      report.steadyPaths,
    );
}
console.log(
  "Verified",
  times.length,
  "live receipts and",
  replayed,
  "replayed deliveries from",
  report.revision,
);
assert.equal(late, 0, "Live receipts at or above the 1,000 ms bound");
