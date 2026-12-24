import { it, expect } from "vitest";
import { narrator, commentaryWorker } from "../server/commentary.js";
import { generate, initial } from "../server/cricket.js";
import { advance } from "../server/simulator.js";
import { isolatedDatabase } from "./database.js";
import { repository } from "../server/db.js";
it("fills the model's compositional templates with recorded scores only", async () => {
  const b = generate(initial(), 5, 1, () => 0.9);
  const tell = narrator(async () => ({
    lines: ["{bowler} to {batter} — {batter} scores four. It's {score}."],
  }));
  expect(await tell(b)).toBe(
    b.bowler + " to " + b.batter + " — " + b.batter + " scores four. It's 4/0.",
  );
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
