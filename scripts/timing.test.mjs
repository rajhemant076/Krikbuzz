import { test } from "vitest";
import assert from "node:assert/strict";
import { diagnostics } from "./timing.mjs";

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
