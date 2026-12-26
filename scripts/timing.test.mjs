import { test } from "vitest";
import assert from "node:assert/strict";
import { diagnostics, pathSpread } from "./timing.mjs";

test("computes socket counter deltas by peer independently of arrival order", () => {
  const row = (id, seq, bytesRead, decoded) => ({
    id,
    seq,
    bytesRead,
    decoded,
    deflate: id === 1,
    created: 10,
    received: 20,
    timing: { enqueueAtMs: 11 },
  });
  const samples = [
    row(1, 1, 500, 600),
    row(2, 1, 100, 100),
    row(2, 2, 200, 190),
    row(1, 2, 550, 690),
  ];
  assert.deepEqual(pathSpread(samples, 0, 2, 2, 0).socketBytes, {
    negotiated: 1,
    read: 150,
    decoded: 180,
  });
  samples[2].bytesRead = 90;
  assert.throws(() => pathSpread(samples, 0, 2, 2, 0));
});

test("path spread cancels fixed clock skew and staggered dispatch, retaining deadline misses", () => {
  const a = {
    seq: 8,
    id: 1,
    created: 100,
    received: 5200,
    timing: { enqueueAtMs: 110 },
  };
  const b = { ...a, id: 2, received: 6220, timing: { enqueueAtMs: 130 } };
  const expected = { worstUpperMs: [1120], spreadMs: [1000], laggingPeers: 1 };
  assert.deepEqual(pathSpread([a, b], 7, 1, 2, -5000), expected);
  assert.deepEqual(
    pathSpread(
      [a, b].map((s) => ({ ...s, received: s.received - 5000 })),
      7,
      1,
      2,
      0,
    ),
    expected,
  );
  assert.throws(() => pathSpread([a, a], 7, 1, 2, 0));
  assert.throws(() => pathSpread([b], 7, 1, 2, 0));
});

test("separates Redis, repair and receiver delays without discounting late samples", () => {
  const rows = [
    {
      created: 1000,
      received: 2300,
      hub: "a",
      timing: {
        path: "redis",
        publishedAtMs: 1010,
        hubAtMs: 1020,
        enqueueAtMs: 1022,
        bufferedBytes: 0,
      },
    },
    {
      created: 1000,
      received: 1320,
      hub: "b",
      timing: {
        path: "history",
        hubAtMs: 1250,
        enqueueAtMs: 1251,
        bufferedBytes: 32,
      },
    },
  ];
  const stats = diagnostics(rows, [-20, 10], [{ at: 2000, delay: 50 }]);
  assert.equal(stats.publishMs.max, 10);
  assert.equal(stats.redisMs.max, 10);
  assert.equal(stats.serverToEnqueueMs.max, 251);
  assert.equal(stats.historyReceipts, 1);
  assert.equal(stats.afterEnqueueUpperMs.max, 1288);
  assert.equal(stats.definitelyLateAfterEnqueue, 1);
  assert.equal(stats.byHub[0].late, 1);
  assert.equal(stats.byHub[1].maxQueuedBytes, 32);
  assert.equal(stats.maxRunnerStallMs, 50);
  rows[0].timing.enqueueAtMs = 500;
  assert.throws(() => diagnostics(rows, [-20, 10], []));
});
