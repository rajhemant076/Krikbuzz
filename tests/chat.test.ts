import { expect, it } from "vitest";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import request from "supertest";
import { createApp } from "../server/app.js";
import { repository } from "../server/db.js";
import { authentication } from "../server/auth.js";
import { isolatedDatabase } from "./database.js";
import fixture from "./fixtures.json";
it.skipIf(!process.env.TEST_DATABASE_URL)(
  "moderates before persistence and broadcast, isolates matches, restores history and throttles concurrent sends",
  () =>
    isolatedDatabase(async (db) => {
      await db.query(
        "INSERT INTO matches(id,home,away) VALUES('other','A','B')",
      );
      const { app, server } = createApp(
        repository(db),
        authentication(db, crypto.randomUUID()),
        undefined,
        db,
        async (_, __, data) => {
          const { text } = data as { text: string };
          if (text === "timeout") throw Error();
          return { decision: text === "abusive" ? "block" : "allow" };
        },
      );
      const api = request(app);
      const {
        body: { token },
      } = await api.post("/api/auth/signup").send(fixture.signup);
      const path = "/api/matches/demo/chat";
      const send = (text: string) =>
        api
          .post(path)
          .set("Authorization", "Bearer " + token)
          .send({ text });
      await api.post(path).send({ text: "hi" }).expect(401);
      await send(" ").expect(400);
      await send("a".repeat(401)).expect(400);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const clients: WebSocket[] = [];
      function connect(id: string) {
        const ws = new WebSocket(
          "ws://127.0.0.1:" +
            (server.address() as AddressInfo).port +
            "/ws?matchId=" +
            id +
            "&since=0",
        );
        clients.push(ws);
        const frames: { type: string; messages?: unknown[] }[] = [];
        ws.on("message", (data) => frames.push(JSON.parse(data.toString())));
        return frames;
      }
      try {
        const a = connect("demo"),
          b = connect("other");
        await expect.poll(() => a.length + b.length).toBe(2);
        await send("abusive").expect(422);
        await send("timeout").expect(503);
        expect((await db.query("SELECT * FROM chat")).rows).toHaveLength(0);
        expect(a).toHaveLength(1);
        const result = await Promise.all(
          Array.from({ length: 5 }, (_, i) => send("Hello " + i)),
        );
        expect(result.map((r) => r.status).sort()).toEqual([
          200, 200, 200, 429, 429,
        ]);
        await expect.poll(() => a.length).toBe(4);
        expect(b).toHaveLength(1);
        const replay = connect("demo");
        await expect.poll(() => replay[0]?.messages?.length).toBe(3);
        expect(JSON.stringify(replay)).not.toMatch(/abusive|timeout|email/);
        await db.query(
          "UPDATE chat_attempts SET attempted_at=now()-interval '11 seconds'",
        );
        await send("Good game").expect(200);
      } finally {
        clients.forEach((c) => c.terminate());
        server.close();
      }
    }),
  20000,
);
