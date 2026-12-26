import { it, expect } from "vitest";
import request from "supertest";
import { isolatedDatabase } from "./database.js";
import { createApp } from "../server/app.js";
import { repository } from "../server/db.js";
import { authentication } from "../server/auth.js";
import fixtures from "./fixtures.json";

it.skipIf(!process.env.TEST_DATABASE_URL)(
  "enforces shared auth and Ask windows across two workers and releases expired limits",
  () =>
    isolatedDatabase(async (db) => {
      const key = crypto.randomUUID();
      const workers = [0, 1].map(() =>
        request(
          createApp(
            repository(db),
            authentication(db, key),
            undefined,
            db,
            async () => ({ intent: "score" }),
          ).app,
        ),
      );
      const fan = await workers[0]
        .post("/api/auth/signup")
        .send(fixtures.signup)
        .expect(200);
      const login = (i: number) =>
        workers[i % 2].post("/api/auth/login").send({});
      const ask = (i: number) =>
        workers[i % 2]
          .post("/api/matches/demo/ask")
          .set("Authorization", "Bearer " + fan.body.token)
          .send({ question: "score?" });
      const batch = async (fn: typeof login, count: number) =>
        (await Promise.all(Array.from({ length: count }, (_, i) => fn(i)))).map(
          (r) => r.status,
        );
      const attempts = await batch(login, 30);
      expect(attempts.filter((s) => s === 400)).toHaveLength(29);
      expect(attempts.filter((s) => s === 429)).toHaveLength(1);
      const questions = await batch(ask, 16);
      expect(questions.filter((s) => s === 200)).toHaveLength(15);
      expect(questions.filter((s) => s === 429)).toHaveLength(1);
      await db.query("UPDATE request_limits SET expires_at=now()");
      await login(1).expect(400);
      await ask(0).expect(200);
    }),
  15000,
);
