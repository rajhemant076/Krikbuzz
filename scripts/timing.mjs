import assert from "node:assert/strict";

// All server-side stamps come from the same host. Only cross-clock differences
// use the offset bounds. History reads can win the race with Redis publication.
export function diagnostics(samples, bounds, stalls) {
  const [low, high] = bounds;
  const ms = (values) => {
    if (!values.length) return null;
    values.sort((a, b) => a - b);
    return {
      p95: values[Math.ceil(0.95 * values.length) - 1],
      max: values.at(-1),
    };
  };
  for (const { timing: t, hub, created } of samples) {
    assert.ok(hub && t && ["redis", "history", "local"].includes(t.path));
    assert.ok(
      Number.isSafeInteger(t.hubAtMs) && Number.isSafeInteger(t.enqueueAtMs),
    );
    assert.ok(created <= t.hubAtMs && t.hubAtMs <= t.enqueueAtMs);
    if (t.path !== "history")
      assert.ok(
        Number.isSafeInteger(t.publishedAtMs) &&
          created <= t.publishedAtMs &&
          t.publishedAtMs <= t.hubAtMs,
      );
    assert.ok(Number.isSafeInteger(t.bufferedBytes) && t.bufferedBytes >= 0);
  }
  const pushed = samples.filter((s) => s.timing.path !== "history");
  const remote = pushed.filter((s) => s.timing.path === "redis");
  return {
    publishMs: ms(pushed.map((s) => s.timing.publishedAtMs - s.created)),
    redisMs: ms(remote.map((s) => s.timing.hubAtMs - s.timing.publishedAtMs)),
    historyReceipts: samples.length - pushed.length,
    serverToEnqueueMs: ms(samples.map((s) => s.timing.enqueueAtMs - s.created)),
    afterEnqueueUpperMs: ms(
      samples.map((s) => s.received + high - s.timing.enqueueAtMs),
    ),
    definitelyLateAfterEnqueue: samples.filter(
      (s) => s.received + low - s.timing.enqueueAtMs >= 1000,
    ).length,
    maxRunnerStallMs: stalls.reduce((n, s) => Math.max(n, s.delay), 0),
    byHub: Object.entries(Object.groupBy(samples, (s) => s.hub))
      .map(([hub, group]) => ({
        hub,
        count: group.length,
        late: group.filter((s) => s.received + high - s.created >= 1000).length,
        maxQueuedBytes: Math.max(...group.map((s) => s.timing.bufferedBytes)),
        maxFanoutMs: Math.max(
          ...group.map((s) => s.timing.enqueueAtMs - s.timing.hubAtMs),
        ),
      }))
      .sort((a, b) => a.hub.localeCompare(b.hub)),
  };
}
