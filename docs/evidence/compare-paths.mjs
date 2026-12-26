// Compare only simultaneous steady deliveries, excluding warmup and replay.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathSpread } from "../../scripts/timing.mjs";

const load = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url)));
const phase = process.argv[2] ?? "13";
assert.match(phase, /^\d+[a-z]?$/);
const { report: pc, raw } = load(`phase${phase}-local.json`);
const { report: hosted, raw: remoteRaw } = load(`phase${phase}-hosted.json`);
assert.equal(hosted.revision, pc.revision + "-runner");
assert.equal(pc.origin, hosted.origin);
assert.deepEqual(
  pc.diagnostics.byHub.map((h) => h.hub),
  hosted.diagnostics.byHub.map((h) => h.hub),
);
for (const [r, data] of [
  [pc, raw],
  [hosted, remoteRaw],
])
  assert.deepEqual(
    r.steadyPaths,
    pathSpread(
      data.samples,
      r.baseline,
      r.steadyBalls,
      r.clients,
      r.clockOffsetBoundsMs[1],
    ),
  );
const first = Math.max(pc.baseline, hosted.baseline) + 1;
const last = Math.min(
  pc.baseline + pc.steadyBalls,
  hosted.baseline + hosted.steadyBalls,
);
assert.ok(last >= first);
const times = new Map(raw.samples.map((s) => [s.seq, s.created]));
for (const s of remoteRaw.samples)
  if (s.seq >= first && s.seq <= last)
    assert.equal(s.created, times.get(s.seq));
const select = (r, key) => {
  const values = r.steadyPaths[key];
  assert.equal(values.length, r.steadyBalls);
  return values.slice(first - r.baseline - 1, last - r.baseline);
};
const [local, remote] = [pc, hosted].map((r) => select(r, "worstUpperMs"));
const pairs = { bothPass: 0, pcOnlyMiss: 0, hostedOnlyMiss: 0, bothMiss: 0 };
for (const [i, ms] of local.entries()) {
  if (ms >= 1000) remote[i] >= 1000 ? pairs.bothMiss++ : pairs.pcOnlyMiss++;
  else remote[i] >= 1000 ? pairs.hostedOnlyMiss++ : pairs.bothPass++;
}
console.log({ first, last, pairs });
for (const r of [pc, hosted]) {
  const spread = select(r, "spreadMs").sort((a, b) => a - b);
  console.log(r === pc ? "PC" : "Hosted", {
    ...(r.steadyPaths.socketBytes
      ? { steadySocketBytes: r.steadyPaths.socketBytes }
      : {}),
    p95SpreadMs: spread[Math.ceil(0.95 * spread.length) - 1],
    maxSpreadMs: spread.at(-1),
    spreadAtLeastOneSecond: spread.filter((ms) => ms >= 1000).length,
    maxUpperMs: Math.max(...select(r, "worstUpperMs")),
  });
}
