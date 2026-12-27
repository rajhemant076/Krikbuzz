import { it, expect } from "vitest";
import { readFile } from "node:fs/promises";
import {
  narrator,
  commentaryWorker,
  matchLine,
} from "../server/commentary.js";
import { repository } from "../server/db.js";
import { generate, initial } from "../server/cricket.js";
import { advance } from "../server/simulator.js";
import { descriptions } from "../shared/commentary.js";
import { isolatedDatabase } from "./database.js";

const SAFE_LINE =
  "{bowler} to {batter}, with {nonStriker} at the other end.";

it.skipIf(!process.env.TEST_DATABASE_URL)(
  "can render each Railway outcome from validated templates with a cold database",
  () => isolatedDatabase(async (db) => {
    const sql = await readFile("deploy/railway-commentary.sql", "utf8");
    await db.query(sql);
    await db.query(sql);
    const tell = narrator(async () => { throw Error("quota"); }, db);
    for (const roll of [0, 0.05, 0.1, 0.2, 0.5, 0.7, 0.79, 0.9, 0.99]) {
      const b = generate(initial(), 5, 1, () => roll);
      for (const seq of [1, 2, 3]) {
        const line = await tell({ ...b, seq });
        expect(line).not.toMatch(/[{}]/);
        expect(line.includes(b.batter) || line.includes(b.bowler)).toBe(true);
      }
    }
  }),
);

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
        async () => ({ line: SAFE_LINE }),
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
      await db.query("UPDATE commentary SET line=NULL");
      const key = JSON.stringify(descriptions({
        ...next, batter: "{batter}", bowler: "{bowler}",
      }));
      await db.query("INSERT INTO commentary_templates VALUES($1,$2)", [
        key, JSON.stringify(["Fake 999", "{batter} scores one. The score is {score}."]),
      ]);
      expect(await generate(next)).toBe(
        next.batter + " scores one. The score is 2/0.",
      );
    }),
  15000,
);

it.skipIf(!process.env.TEST_DATABASE_URL)(
  "recovers exhausted jobs and writes a fresh grounded line for each delivery",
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
      let calls = 0;
      const model = async (task: string) => {
        calls++;
        if (task !== "commentary") throw Error("Unexpected task");
        return { line: SAFE_LINE };
      };
      const retry = commentaryWorker(db, model, () => {});
      retry.run();
      await retry.stop();
      let balls = await repository(db).history("demo", 0);
      expect(balls.map((b) => b.source)).toEqual(["ai"]);
      expect(balls[0].commentary).toContain(balls[0].batter);
      await db.query("UPDATE matches SET next_due=now()");
      await advance(db, () => 0.5);
      const fresh = commentaryWorker(db, model, () => {});
      fresh.run();
      await fresh.stop();
      balls = await repository(db).history("demo", 0);
      expect(calls).toBe(2);
      expect(balls.map((b) => b.source)).toEqual(["ai", "ai"]);
      expect(balls[1].commentary).toContain(balls[1].batter);
      expect(balls[1].commentary).not.toBe(balls[0].commentary);
    }),
  15000,
);

it("fills the model's per-ball placeholders in validated prose", async () => {
  const b = generate(initial(), 5, 1, () => 0.9);
  const one = narrator(async () => ({ line: "{batter} finds the boundary." }));
  expect(await one(b)).toBe(b.batter + " finds the boundary.");
  await expect(narrator(async () => ({ line: "A glorious boundary." }))(b)).rejects.toThrow();
  // Six is present in the scoreboard, but this delivery was a four.
  const four = generate({ ...initial(), runs: 2 }, 5, 2, () => 0.9);
  await expect(narrator(async () => ({ line: "{batter} smashes a six." }))(four)).rejects.toThrow();
  const tell = narrator(async () => ({ line: SAFE_LINE }));
  expect(await tell(b)).toBe(
    b.bowler +
      " to " +
      b.batter +
      ", with " +
      b.nonStriker +
      " at the other end.",
  );
});

it("accepts a validated legacy lines array only when one candidate is grounded", async () => {
  const b = generate(initial(), 5, 1, () => 0.9);
  const tell = narrator(async () => ({
    lines: ["A 150 metre rocket!", SAFE_LINE],
  }));
  expect(await tell(b)).toContain(b.batter);
});

it("rejects raw numbers, invented names and false claims instead of caching a template", async () => {
  const ball = generate(initial(), 5, 1, () => 0.9);
  const invalid = [
    "A 150 metre helicopter shot!",
    "A. Rao smashes it through the covers.",
    "{batter} hits a magnificent six off {bowler}.",
    "{bowler} fires in a short ball, {batter} scores four.",
    "{batter} drives through the covers for four.",
    "{batter} sends {bowler} sailing over the rope for FOUR.",
    "{batter} finds a gap off {bowler}.",
    "{batter} gets a single off {bowler}.",
    "{batter} is out lbw to {bowler}.",
    "{batter} wins it with that shot.",
    "{batter} finds the boundary off {bowler} with three runs.",
    "{batter} adds four runs off {bowler} with {unknown} watching.",
  ];
  for (const line of invalid) {
    await expect(
      narrator(async () => ({ line }))(ball),
    ).rejects.toThrow();
  }
  let calls = 0;
  const tell = narrator(async () => {
    calls++;
    return { line: SAFE_LINE };
  });
  expect(await tell(ball)).toContain(ball.batter);
  const changed = {
    ...ball,
    batter: "New player",
    nonStriker: "Other player",
    bowler: "New bowler",
  };
  const text = await tell(changed);
  expect(text).toContain("New player");
  expect(text).toContain("Other player");
  expect(text).toContain("New bowler");
  expect(calls).toBe(2);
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
        async () => {
          entered = true;
          await barrier;
          return { line: SAFE_LINE };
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
