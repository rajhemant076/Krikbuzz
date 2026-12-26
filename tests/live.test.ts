import { it, expect } from "vitest";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { liveHub, waveSchedule } from "../server/live.js";
import { generate, initial } from "../server/cricket.js";
import type { Delivery } from "../shared/cricket.js";
import { matchSchema } from "../shared/contract.js";
import fixture from "./fixtures.json";
it("interleaves two workers and avoids adding delay when publication is already late", () => {
  const local = { path: "local" as const, publishedAtMs: 1000, hubAtMs: 1000 };
  const remote = { ...local, path: "redis" as const, hubAtMs: 1002 };
  const a = waveSchedule(25, local);
  const b = waveSchedule(25, remote).map((t) => t + 2);
  expect([...a, ...b].sort((x, y) => x - y)).toEqual(
    Array.from({ length: 14 }, (_, i) => i * 4),
  );
  expect(waveSchedule(6, remote)).toEqual([0]);
  expect(waveSchedule(50, { ...remote, hubAtMs: 1064 })).toEqual([0]);
  expect(waveSchedule(100000, remote).at(-1)).toBeLessThan(64);
});
it("shares replay reads and sends timing only on opted-in connections", async () => {
  const server = createServer();
  let notify!: (ball: Delivery) => void;
  let reads = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = generate(initial(), 5, 1, () => 0.5);
  const second = generate(first.scoreAfter, 5, 2, () => 0.5);
  const hub = liveHub(
    server,
    {
      matches: async () => [
        { ...matchSchema.parse(fixture.match), id: "demo", lastSeq: 1 },
      ],
      history: async () => {
        reads++;
        await gate;
        return [first];
      },
    },
    {
      subscribe(fn) {
        notify = fn;
        return () => true;
      },
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url =
    "ws://127.0.0.1:" +
    (server.address() as AddressInfo).port +
    "/ws?matchId=demo&since=0";
  const connections = Array.from(
    { length: 8 },
    (_, i) =>
      new WebSocket(url, {
        perMessageDeflate: i !== 1,
        headers: i === 0 ? { "X-Delivery-Timing": "1" } : {},
      }),
  );
  const frames: unknown[][] = connections.map(() => []);
  const bytes = connections.map(() => 0);
  try {
    await Promise.all(
      connections.map((ws, i) => {
        ws.on("upgrade", (res) => {
          res.socket.on("data", (chunk) => {
            bytes[i] += chunk.length;
          });
        });
        ws.on("message", (data) => frames[i].push(JSON.parse(data.toString())));
        return once(ws, "open");
      }),
    );
    expect(reads).toBe(1);
    expect(connections[1].extensions).toBe("");
    expect(connections[2].extensions).toBe("permessage-deflate");
    release();
    await expect
      .poll(() => frames.every((list) => list.length === 1))
      .toBe(true);
    expect(bytes[2]).toBeGreaterThan(0);
    expect(bytes[2]).toBeLessThan(bytes[1]);
    bytes.fill(0);
    notify(second);
    await expect
      .poll(() => frames.every((list) => list.length === 2))
      .toBe(true);
    expect(frames[0]).toMatchObject([
      { seq: 1, timing: { path: "history" } },
      {
        seq: 2,
        timing: {
          path: "local",
          publishedAtMs: expect.any(Number),
          hubAtMs: expect.any(Number),
          enqueueAtMs: expect.any(Number),
          bufferedBytes: 0,
        },
      },
    ]);
    for (const normal of frames.slice(1))
      expect(normal).toEqual([first, second]);
    expect(bytes[2]).toBeGreaterThan(0);
    expect(bytes[2]).toBeLessThan(bytes[1]);
    const third = generate(second.scoreAfter, 5, 3, () => 0.5);
    const fourth = generate(third.scoreAfter, 5, 4, () => 0.5);
    notify(third);
    notify(fourth);
    hub.publish("demo", {
      type: "commentary",
      ballSeq: 4,
      commentary: "Four",
      source: "ai",
    });
    await expect
      .poll(() => frames.every((list) => list.length === 5))
      .toBe(true);
    for (const list of frames)
      expect(list.slice(2)).toMatchObject([
        { seq: 3 },
        { seq: 4 },
        { type: "commentary", ballSeq: 4 },
      ]);
    const signals = await Promise.all(
      connections.map((ws) => once(ws, "ping")),
    );
    expect(signals.map(([data]) => data.toString())).toEqual(
      connections.map(() => "demo:4"),
    );
    expect(frames.every((list) => list.length === 5)).toBe(true);
  } finally {
    release();
    connections.forEach((ws) => ws.terminate());
    hub.close();
    server.close();
  }
});
it("serializes racing replay, ignores duplicates, repairs skipped and silent commits and isolates rooms", async () => {
  const server = createServer();
  let notify!: (b: Delivery) => void;
  let head = 3;
  const row = (n: number) => generate(initial(), 5, n, () => 0.5);
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const hub = liveHub(
    server,
    {
      matches: async () =>
        ["demo", "other"].map((id) => ({
          ...matchSchema.parse(fixture.match),
          id,
          lastSeq: id === "demo" ? head : 0,
        })),
      history: async (id, from) => {
        const items = Array.from({ length: head - from }, (_, i) =>
          row(from + i + 1),
        );
        if (from === 1) await barrier;
        return items;
      },
    },
    {
      subscribe(send) {
        notify = send;
        return () => true;
      },
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url =
    "ws://127.0.0.1:" + (server.address() as AddressInfo).port + "/ws?matchId=";
  const other = new WebSocket(url + "other&since=0");
  const first = new WebSocket(url + "demo&since=1");
  const received: number[] = [];
  const outsiders: number[] = [];
  first.on("message", (data) => received.push(JSON.parse(data.toString()).seq));
  other.on("message", (data) =>
    outsiders.push(JSON.parse(data.toString()).seq),
  );
  try {
    await Promise.all([once(first, "open"), once(other, "open")]);
    head = 4;
    notify(row(4));
    notify(row(4));
    release();
    await expect.poll(() => received).toEqual([2, 3, 4]);
    head = 6;
    notify(row(6));
    notify(row(5));
    await expect.poll(() => received).toEqual([2, 3, 4, 5, 6]);
    head = 7;
    await expect
      .poll(() => received, { timeout: 2000 })
      .toEqual([2, 3, 4, 5, 6, 7]);
    expect(outsiders).toEqual([]);
    const future = new WebSocket(url + "demo&since=100");
    const [, response] = await once(future, "unexpected-response");
    expect(response.statusCode).toBe(409);
    response.resume();
  } finally {
    other.terminate();
    first.terminate();
    hub.close();
    server.close();
  }
});
