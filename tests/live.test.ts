import { it, expect } from "vitest";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { liveHub } from "../server/live.js";
import { generate, initial } from "../server/cricket.js";
import type { Delivery } from "../shared/cricket.js";
import { matchSchema } from "../shared/contract.js";
import fixture from "./fixtures.json";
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
