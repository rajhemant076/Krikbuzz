import { it, expect } from "vitest";
import { isolatedDatabase } from "./database.js";
import { advance, simulator } from "../server/simulator.js";
import { repository } from "../server/db.js";
import { authentication, register } from "../server/auth.js";
import { createApp } from "../server/app.js";
import request from "supertest";
import fixture from "./fixtures.json";
import { deliverySchema } from "../shared/cricket.js";
const testDB = it.skipIf(!process.env.TEST_DATABASE_URL);
testDB(
  "serializes ticks, rolls back failures and loops without sequence resets",
  () =>
    isolatedDatabase(async (db) => {
      const store = repository(db);
      await db.query("UPDATE matches SET overs_limit=1");
      await expect(
        advance(db, () => {
          throw Error("fault");
        }),
      ).rejects.toThrow("fault");
      expect((await store.matches())[0].lastSeq).toBe(0);
      // A queue failure must roll back the score and delivery together.
      await db.query(
        "ALTER TABLE commentary ADD CONSTRAINT reject_test CHECK (seq<>1)",
      );
      await expect(advance(db, () => 0.5)).rejects.toThrow(/reject_test/);
      expect((await store.matches())[0].lastSeq).toBe(0);
      expect(await store.history("demo", 0)).toEqual([]);
      await db.query("ALTER TABLE commentary DROP CONSTRAINT reject_test");
      expect(
        (
          await Promise.all(
            Array.from({ length: 6 }, () => advance(db, () => 0.5)),
          )
        ).filter(Boolean),
      ).toHaveLength(1);
      for (let seq = 2; seq <= 13; seq++) {
        await db.query("UPDATE matches SET next_due=now()");
        const ball = deliverySchema.parse(await advance(db, () => 0.5));
        expect(ball.seq).toBe(seq);
        expect((await repository(db).matches())[0]).toMatchObject({
          lastSeq: seq,
          innings: ball.innings,
          runs: ball.scoreAfter.runs,
          legalBalls: ball.scoreAfter.legalBalls,
          gameNo: ball.gameNo,
        });
      }
      expect(await store.history("demo", 11)).toMatchObject([
        { seq: 12, gameNo: 1, innings: 2 },
        { seq: 13, gameNo: 2, innings: 1 },
      ]);
    }),
);
testDB("allows only admins to start the demo and ignores repeated starts", () =>
  isolatedDatabase(async (db) => {
    const sim = simulator(db);
    const { app } = createApp(
      repository(db),
      authentication(db, crypto.randomUUID()),
      sim,
    );
    const api = request(app);
    const path = "/api/matches/demo/simulate";
    await api.post(path).expect(401);
    const fan = await api
      .post("/api/auth/signup")
      .send(fixture.signup)
      .expect(200);
    await api
      .post(path)
      .set("Authorization", "Bearer " + fan.body.token)
      .expect(403);
    const email = "staff@example.test";
    await register(db, { ...fixture.signup, email }, "admin");
    const admin = await api
      .post("/api/auth/login")
      .send({ ...fixture.login, email })
      .expect(200);
    const bearer = "Bearer " + admin.body.token;
    await api
      .post("/api/matches/unknown/simulate")
      .set("Authorization", bearer)
      .expect(404);
    try {
      await Promise.all(
        [1, 2, 3].map(() =>
          api.post(path).set("Authorization", bearer).expect(200),
        ),
      );
    } finally {
      await sim.stop();
    }
    expect(await repository(db).history("demo", 0)).toHaveLength(1);
  }),
);
