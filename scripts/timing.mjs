import assert from "node:assert/strict";

// Compare the same balls across runners without synchronizing their clocks.
// Within a sequence, subtract each send checkpoint before taking the range.
export function pathSpread(samples, baseline, length, clients, high) {
  const groups = Object.groupBy(samples, (s) => s.seq);
  const worstUpperMs = [];
  const spreadMs = [];
  let laggingPeers = 0;
  for (let i = 1; i <= length; i++) {
    const rows = groups[baseline + i];
    assert.equal(rows?.length, clients);
    assert.equal(new Set(rows.map((s) => s.id)).size, clients);
    assert.ok(rows.every((s) => !s.replay && s.created === rows[0].created));
    const offsets = rows.map((s) => s.received - s.timing.enqueueAtMs);
    const first = Math.min(...offsets);
    laggingPeers += offsets.filter((t) => t - first >= 1000).length;
    spreadMs.push(Math.max(...offsets) - first);
    worstUpperMs.push(
      Math.max(...rows.map((s) => s.received + high - s.created)),
    );
  }
  const result = { worstUpperMs, spreadMs, laggingPeers };
  // Compare counters on the same uninterrupted socket, excluding handshakes
  // and reconnects. Includes side events and possible socket read-ahead.
  const first = groups[baseline + 1];
  if (first.some((s) => s.bytesRead !== undefined) && length > 1) {
    const last = groups[baseline + length];
    const bytes = { negotiated: 0, read: 0, decoded: 0 };
    for (const a of first) {
      const b = last.find((s) => s.id === a.id);
      assert.ok(b && typeof a.deflate === "boolean" && a.deflate === b.deflate);
      if (a.deflate) bytes.negotiated++;
      for (const key of ["bytesRead", "decoded"]) {
        assert.ok(
          Number.isSafeInteger(a[key]) &&
            Number.isSafeInteger(b[key]) &&
            b[key] >= a[key] &&
            a[key] >= 0,
        );
      }
      bytes.read += b.bytesRead - a.bytesRead;
      bytes.decoded += b.decoded - a.decoded;
    }
    result.socketBytes = bytes;
  }
  return result;
}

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
