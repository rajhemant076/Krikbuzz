import { it, expect } from "vitest";
import request from "supertest";
import { Pool } from "pg";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { authentication, register } from "../server/auth.js";
import { isolatedDatabase } from "./database.js";
import { createApp } from "../server/app.js";
import { advance, simulator } from "../server/simulator.js";
import { repository } from "../server/db.js";
import { settle, submit, rankings } from "../server/predictions.js";
import fixtures from "./fixtures.json";
import type { Ranking } from "../shared/predictions.js";
const testDB = it.skipIf(!process.env.TEST_DATABASE_URL);
async function tick(db: Pool, n = 0.5) {
  await db.query("UPDATE matches SET next_due=now() WHERE id='demo'");
  return (await advance(db, () => n))!;
}
const pick = { innings: 1, over: 1, bucket: "0-5" } as const;
const route = "/api/matches/demo/predictions";
const board = "/api/matches/demo/leaderboard";
testDB(
  "keeps opening picks separate across games, locks on an opening wide and scores once",
  () =>
    isolatedDatabase(async (db) => {
      const fan = await register(db, fixtures.signup);
      const late = await register(db, {
        ...fixtures.signup,
        email: "other@example.test",
      });
      await db.query("UPDATE matches SET overs_limit=1");
      expect((await submit(db, "demo", fan.id, pick, "1")).status).toBe(200);
      for (let n = 0; n < 6; n++) await tick(db, 0.5);
      await tick(db, 0.2);
      expect((await submit(db, "demo", fan.id, pick, "1")).status).toBe(409);
      const api = request(
        createApp(
          repository(db),
          authentication(db, crypto.randomUUID()),
          simulator(db),
          db,
        ).app,
      );
      const login = async (email: string) =>
        (
          await api
            .post("/api/auth/login")
            .send({ email, password: fixtures.signup.password })
            .expect(200)
        ).body.token;
      const newcomer = await register(db, {
        ...fixtures.signup,
        email: "opener@example.test",
      });
      const token = await login(newcomer.email);
      expect((await submit(db, "demo", newcomer.id, pick, "2")).status).toBe(
        200,
      );
      const reload = await api
        .get(board)
        .set("Authorization", "Bearer " + token)
        .expect(200);
      expect(JSON.parse(reload.headers["x-pending-opener"])).toMatchObject({
        ...pick,
        gameNo: 2,
        state: "pending",
      });
      expect(reload.body.map((r: Ranking) => r.userId)).toEqual([fan.id]);
      expect(
        (await api.get(board)).headers["x-pending-opener"],
      ).toBeUndefined();
      expect(
        (
          await api
            .get(board)
            .set("Authorization", "Bearer " + (await login(fan.email)))
        ).headers["x-pending-opener"],
      ).toBeUndefined();
      expect((await submit(db, "demo", fan.id, pick, "2")).body).toMatchObject({
        gameNo: 2,
        state: "pending",
      });
      for (let n = 0; n < 5; n++) await tick(db, 0.2);
      expect((await submit(db, "demo", fan.id, pick)).status).toBe(409);
      expect((await rankings(db, "demo", fan.id))[0].points).toBe(3);
      expect(await tick(db, 0)).toMatchObject({ gameNo: 2, extra: "wide" });
      expect((await submit(db, "demo", late.id, pick, "2")).status).toBe(409);
      for (let n = 0; n < 6; n++) await tick(db, 0.2);
      expect(
        (await rankings(db, "demo", fan.id)).find((r) => r.userId === fan.id),
      ).toMatchObject({
        points: 10,
        scored: 1,
        picks: [{ gameNo: 2, actualRuns: 1 }],
      });
    }),
  15000,
);
testDB(
  "enforces fan access, one pick per fan, opening extras, leaderboard privacy and exact-once awards",
  () =>
    isolatedDatabase(async (db) => {
      const { app } = createApp(
        repository(db),
        authentication(db, crypto.randomUUID()),
        simulator(db),
        db,
      );
      const api = request(app);
      const fan = await api
        .post("/api/auth/signup")
        .send(fixtures.signup)
        .expect(200);
      const bearer = "Bearer " + fan.body.token;
      const post = (p: object) =>
        api.post(route).set("Authorization", bearer).send(p);
      await api.get(board).expect(200, []);
      await api.get("/api/matches/other/leaderboard").expect(404);
      await api.post(route).send(pick).expect(401);
      await api
        .post("/api/matches/other/predictions")
        .set("Authorization", bearer)
        .send(pick)
        .expect(404);
      await post({ ...pick, bucket: "0-6" }).expect(400);
      await post({ ...pick, over: 2 }).expect(409);
      await post(pick).set("X-Game-No", "2").expect(409);
      await db.query("UPDATE users SET role='admin'");
      await post(pick).expect(403);
      await db.query("UPDATE users SET role='fan'");
      const race = await Promise.all(
        Array.from({ length: 8 }, () => post(pick)),
      );
      expect(race.map((r) => r.status).sort()).toEqual([
        200, 409, 409, 409, 409, 409, 409, 409,
      ]);
      const bob = await register(db, {
        ...fixtures.signup,
        email: "bob@example.test",
      });
      await submit(db, "demo", bob.id, { ...pick, bucket: "6-10" });
      await tick(db, 0);
      expect((await api.get("/api/matches")).body[0].predictionTarget).toEqual({
        innings: 1,
        over: 2,
      });
      const late = await register(db, {
        ...fixtures.signup,
        email: "late@example.test",
      });
      expect((await submit(db, "demo", late.id, pick)).status).toBe(409);
      await post({ ...pick, over: 2 }).expect(200);
      for (let i = 0; i < 5; i++) await tick(db);
      const final = await tick(db, 0.2);
      const tx = await db.connect();
      try {
        await settle(tx, "demo", final);
      } finally {
        tx.release();
      }
      const rows = (await api.get(board).expect(200)).body;
      expect(rows).toMatchObject([
        { userId: bob.id, points: 10, rank: 1, scored: 1 },
        { userId: fan.body.user.id, points: 3, rank: 2, scored: 1 },
      ]);
      expect(JSON.stringify(rows)).not.toMatch(/picks|bucket|email/);
      const personal = (await api.get(board).set("Authorization", bearer)).body;
      expect(personal[0].picks).toBeUndefined();
      expect(personal[1].picks).toMatchObject([
        { state: "pending", over: 2 },
        { state: "scored", actualRuns: 6, points: 3 },
      ]);
      await tick(db, 0.05);
      expect(
        (await submit(db, "demo", late.id, { ...pick, over: 2 })).status,
      ).toBe(409);
    }),
  20000,
);

testDB(
  "voids partial and unplayed overs, resets the leaderboard and rejects an old game",
  () =>
    isolatedDatabase(async (db) => {
      const fan = await register(db, fixtures.signup);
      await db.query("UPDATE matches SET overs_limit=2");
      for (let i = 0; i < 12; i++) await tick(db, 0.2);
      const p = { ...pick, innings: 2 };
      expect((await submit(db, "demo", fan.id, p)).status).toBe(200);
      await tick(db, 0.2);
      expect((await submit(db, "demo", fan.id, { ...p, over: 2 })).status).toBe(
        200,
      );
      await tick(db, 0.5);
      const [entry] = await rankings(db, "demo", fan.id);
      expect(entry.picks?.map((b) => b.state)).toEqual(["void", "void"]);
      expect(entry.points).toBe(0);
      expect((await submit(db, "demo", fan.id, pick, "2")).status).toBe(200);
      await tick(db);
      expect(await rankings(db, "demo")).toMatchObject([
        { points: 0, scored: 0 },
      ]);
      expect(
        (await submit(db, "demo", fan.id, { ...pick, over: 2 }, "1")).status,
      ).toBe(409);
      expect(
        (await submit(db, "demo", fan.id, { ...pick, over: 2 }, "2")).status,
      ).toBe(200);
    }),
  15000,
);

testDB(
  "two sockets receive identical shared ranks after the sixth legal ball commits",
  () =>
    isolatedDatabase(async (db) => {
      const sim = simulator(db);
      const { server } = createApp(
        repository(db),
        authentication(db, crypto.randomUUID()),
        sim,
        db,
      );
      for (const email of ["a@example.test", "b@example.test"]) {
        const user = await register(db, { ...fixtures.signup, email });
        await submit(db, "demo", user.id, pick);
      }
      for (let i = 0; i < 5; i++) await tick(db, 0.2);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const clients = [1, 2].map(
        () =>
          new WebSocket(
            "ws://127.0.0.1:" +
              (server.address() as AddressInfo).port +
              "/ws?matchId=demo&since=5",
          ),
      );
      try {
        const results = clients.map(
          (ws) =>
            new Promise<Ranking[]>((resolve) =>
              ws.on("message", (data) => {
                const msg = JSON.parse(data.toString());
                if (msg.type === "leaderboard") resolve(msg.rows);
              }),
            ),
        );
        await Promise.all(clients.map((ws) => once(ws, "open")));
        await db.query("UPDATE matches SET next_due=now()");
        sim.start();
        const [a, b] = await Promise.all(results);
        expect(a).toEqual(b);
        expect(a).toEqual(await rankings(db, "demo"));
        expect(a.map((r) => r.rank)).toEqual([1, 1]);
        expect(a.every((r) => r.scored === 1 && !r.picks)).toBe(true);
      } finally {
        await sim.stop();
        clients.forEach((ws) => ws.terminate());
        server.close();
      }
    }),
  15000,
);
