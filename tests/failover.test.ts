import { it, expect, vi } from "vitest";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { liveHub } from "../server/live.js";
import { simulator, advance } from "../server/simulator.js";
import { repository } from "../server/db.js";
import { isolatedDatabase } from "./database.js";
it.skipIf(!process.env.TEST_DATABASE_URL || !process.env.TEST_REDIS_URL)(
  "continues on the other hub after writer loss and catches an unpublished commit",
  async () =>
    isolatedDatabase(async (db) => {
      vi.stubEnv("REDIS_URL", process.env.TEST_REDIS_URL);
      vi.stubEnv("REDIS_CHANNEL", crypto.randomUUID());
      const store = repository(db);
      const hubs = [1, 2].map(() => {
        const server = createServer();
        const sim = simulator(db);
        const sockets = liveHub(server, store, sim);
        server.listen(0, "127.0.0.1");
        return { server, sim, sockets, ready: once(server, "listening") };
      });
      const clients: WebSocket[] = [];
      const received: number[] = [];
      async function join(index: number, since: number) {
        const port = (hubs[index].server.address() as AddressInfo).port;
        const ws = new WebSocket(
          "ws://127.0.0.1:" + port + "/ws?matchId=demo&since=" + since,
        );
        clients.push(ws);
        ws.on("message", (frame) =>
          received.push(JSON.parse(frame.toString()).seq),
        );
        await once(ws, "open");
        return ws;
      }
      try {
        await Promise.all(hubs.map((h) => h.ready));
        const first = await join(0, 0);
        hubs[0].sim.start();
        await expect.poll(() => received, { timeout: 2500 }).toEqual([1]);
        await hubs[0].sim.stop();
        first.terminate();
        hubs[0].server.close();
        await db.query("UPDATE matches SET next_due=now()");
        hubs[1].sim.start();
        await expect
          .poll(async () => (await store.matches())[0].lastSeq)
          .toBe(2);
        await hubs[1].sim.stop();
        await join(1, 1);
        await expect.poll(() => received).toEqual([1, 2]);
        // Commit directly to simulate a writer failing before Redis publication.
        await db.query("UPDATE matches SET next_due=now()");
        await advance(db);
        await expect.poll(() => received, { timeout: 2000 }).toEqual([1, 2, 3]);
      } finally {
        clients.forEach((c) => c.terminate());
        for (const h of hubs) {
          await h.sim.stop();
          h.sockets.close();
          if (h.server.listening)
            await new Promise<void>((resolve) =>
              h.server.close(() => resolve()),
            );
        }
        vi.unstubAllEnvs();
      }
    }),
  10000,
);
