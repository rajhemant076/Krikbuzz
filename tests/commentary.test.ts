import { it, expect } from "vitest";
import { narrator, commentaryWorker, matchLine } from "../server/commentary.js";
it("adds the actual chase equation, target and over without promising a free hit after victory", () => {
  const shot = generate({ ...initial(1, 10), legalBalls: 5 }, 2, 6, () => 0.9);
  expect(matchLine("Four.", shot, 2)).toBe("Four. 6 needed from 6 balls.");
  const win = generate(initial(1, 1), 2, 1, () => 0.05);
  expect(matchLine("No-ball. Free hit to follow.", win, 2)).toBe(
    "No-ball. Target reached!",
  );
  const last = generate({ ...initial(), legalBalls: 5 }, 1, 6, () => 0.5);
  expect(matchLine("One.", last, 1)).toBe("One. Target set at 2.");
  const over = generate({ ...initial(), legalBalls: 5 }, 2, 6, () => 0.5);
  expect(matchLine("One.", over, 2)).toContain("End of over 1.");
});
import { generate, initial } from "../server/cricket.js";
import { advance } from "../server/simulator.js";
import { isolatedDatabase } from "./database.js";
it.skipIf(!process.env.TEST_DATABASE_URL)(
  "grounds delayed over totals, streaks and extras without leaking future balls or previous overs",
  () =>
    isolatedDatabase(async (db) => {
      for (const n of [0.9, 0.999, 0, 0.1, 0.2, 0.2, 0.2, 0.2, 0.2, 0.2]) {
        await db.query("UPDATE matches SET next_due=now()");
        await advance(db, () => n);
      }
      const worker = commentaryWorker(
        db,
        async (_, __, data) => ({
          lines: [(data as { clauses: string[] }).clauses[0]],
        }),
        () => {},
      );
      worker.run();
      await worker.stop();
      const balls = await repository(db).history("demo", 0);
      expect(balls[0].commentary).not.toContain("Back-to-back");
      expect(balls[1].commentary).toContain(
        "Back-to-back boundaries bring 10 runs.",
      );
      expect(balls[6].commentary).toContain(
        "Over 1 ends with 11 runs and 1 wicket.",
      );
      expect(balls[7].commentary).not.toContain("in a row");
      expect(balls[9].commentary).toContain("3 dot balls in a row.");
    }),
  15000,
);
import { repository } from "../server/db.js";
it.skipIf(!process.env.TEST_DATABASE_URL)(
  "reconstructs only verified historical templates and replaces the old players and score",
  () =>
    isolatedDatabase(async (db) => {
      const original = (await advance(db, () => 0.5))!;
      const unavailable = async () => {
        throw Error("quota exhausted");
      };
      const generate = narrator(unavailable, db);
      await expect(generate(original)).rejects.toThrow("quota exhausted");
      await db.query("UPDATE commentary SET line='Unverified 999 runs!'");
      await expect(generate(original)).rejects.toThrow("quota exhausted");
      await db.query("UPDATE commentary SET line=$1", [
        original.batter + " scores one. The score is 1/0.",
      ]);
      await db.query("UPDATE matches SET next_due=now()");
      const next = (await advance(db, () => 0.5))!;
      expect(await generate(next)).toBe(
        next.batter + " scores one. The score is 2/0.",
      );
    }),
  15000,
);
it.skipIf(!process.env.TEST_DATABASE_URL)(
  "recovers exhausted jobs and reuses verified AI lines across restarts",
  () =>
    isolatedDatabase(async (db) => {
      await advance(db, () => 0.5);
      await db.query("UPDATE commentary SET attempts=3, due=now()");
      const failed = commentaryWorker(
        db,
        async () => {
          throw Error("offline");
        },
        () => {},
      );
      failed.run();
      await failed.stop();
      expect(
        (await db.query("SELECT attempts,line FROM commentary")).rows,
      ).toEqual([{ attempts: 4, line: null }]);
      await db.query("UPDATE commentary SET due=now()");
      const retry = commentaryWorker(
        db,
        async (_, __, data) => ({
          lines: [(data as { clauses: string[] }).clauses[0]],
        }),
        () => {},
      );
      retry.run();
      await retry.stop();
      await db.query("UPDATE matches SET next_due=now()");
      await advance(db, () => 0.5);
      const restored = commentaryWorker(
        db,
        async () => {
          throw Error("offline");
        },
        () => {},
      );
      restored.run();
      await restored.stop();
      const balls = await repository(db).history("demo", 0);
      expect(balls.map((b) => b.source)).toEqual(["ai", "ai"]);
      expect(balls[1].commentary).toContain(balls[1].batter);
    }),
  15000,
);
it("fills the model's compositional templates with recorded scores only", async () => {
  const b = generate(initial(), 5, 1, () => 0.9);
  const tell = narrator(async () => ({
    lines: ["{bowler} to {batter} — {batter} scores four. It's {score}."],
  }));
  expect(await tell(b)).toBe(b.batter + " scores four. It's 4/0.");
});
it("rejects imaginary detail and reuses only validated clauses with fresh names", async () => {
  const ball = generate(initial(), 5, 1, () => 0.9);
  await expect(
    narrator(async () => ({ lines: ["A 150 metre helicopter shot!"] }))(ball),
  ).rejects.toThrow();
  let calls = 0;
  const tell = narrator(async (_, __, data) => {
    calls++;
    return { lines: [(data as { clauses: string[] }).clauses[0]] };
  });
  expect(await tell(ball)).toContain(ball.batter);
  expect(await tell({ ...ball, batter: "New player" })).toContain("New player");
  expect(calls).toBe(1);
});
it.skipIf(!process.env.TEST_DATABASE_URL)(
  "a stalled model cannot delay new deliveries and updates a single replay line",
  () =>
    isolatedDatabase(async (db) => {
      const first = (await advance(db, () => 0.5))!;
      expect(first.source).toBe("fallback");
      let release!: () => void;
      const barrier = new Promise<void>((resolve) => {
        release = resolve;
      });
      let entered = false;
      const events: unknown[] = [];
      const worker = commentaryWorker(
        db,
        async (_, __, data) => {
          entered = true;
          await barrier;
          return { lines: [(data as { clauses: string[] }).clauses[1]] };
        },
        (_, event) => events.push(event),
      );
      worker.run();
      try {
        await expect.poll(() => entered, { timeout: 4000 }).toBe(true);
        await db.query("UPDATE matches SET next_due=now()");
        expect((await advance(db, () => 0.9))!.seq).toBe(2);
        expect(events).toHaveLength(0);
      } finally {
        release();
        await worker.stop();
      }
      expect(events).toMatchObject([
        { type: "commentary", ballSeq: 1, source: "ai" },
      ]);
      expect(await repository(db).history("demo", 0)).toMatchObject([
        { seq: 1, source: "ai" },
        { seq: 2, source: "fallback" },
      ]);
    }),
  15000,
);
