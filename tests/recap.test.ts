import { it, expect, vi } from "vitest";
import { compose, processRecap, recentRecaps } from "../server/recap.js";
import { initial, generate } from "../server/cricket.js";
import { mergeRecap } from "../shared/recap.js";
import { advance } from "../server/simulator.js";
import { isolatedDatabase } from "./database.js";
import { RateLimited } from "../server/ai.js";
it("refuses invented or duplicate AI picks and keeps exactly three grounded highlights", async () => {
  const ball = generate({ ...initial(), legalBalls: 29 }, 5, 30, () => 0.9);
  const fallback = await compose([ball], "India", "Australia", async () => ({
    headline: 0,
    picks: [0, 0, 1],
  }));
  expect(fallback.source).toBe("fallback");
  expect(fallback.summary).toContain("Australia need 5");
  expect(fallback.highlights[2]).toBe("1 four accounted for 4 of 4 runs.");
  expect(
    await compose([ball], "India", "Australia", async () => ({
      headline: 0,
      picks: [0, 1, 99],
    })),
  ).toEqual(fallback);
  const selected = await compose([ball], "India", "Australia", async () => ({
    headline: 1,
    picks: [2, 1, 0],
  }));
  expect(selected.source).toBe("ai");
  expect(selected.highlights).toEqual([...fallback.highlights].reverse());
  expect(mergeRecap([selected], fallback)).toEqual([selected]);
});
it.skipIf(!process.env.TEST_DATABASE_URL)(
  "claims each innings once across workers, persists fallback and upgrades after a retry",
  async () =>
    isolatedDatabase(async (db) => {
      const model = vi.fn(async () => ({ headline: 0, picks: [0, 2, 3] }));
      for (let i = 0; i < 30; i++) {
        await db.query("UPDATE matches SET next_due=now()");
        await advance(db, () => 0.3);
      }
      const jobs = await Promise.all([
        processRecap(db, model),
        processRecap(db, model),
      ]);
      expect(jobs.filter(Boolean)).toHaveLength(1);
      expect(model).toHaveBeenCalledTimes(1);
      await db.query("UPDATE matches SET next_due=now()");
      await advance(db, () => 0.5);
      await db.query("UPDATE recap_capacity SET available_at=now()");
      const failed = await processRecap(db, async () => {
        throw new RateLimited(Date.now() + 3600000);
      });
      expect(failed?.recap.source).toBe("fallback");
      expect(failed?.recap.summary).toContain("Australia won by 10 wickets");
      expect(
        (
          await db.query(
            "SELECT due > now()+interval '59 minutes' AS delayed FROM innings_recaps WHERE innings=2",
          )
        ).rows[0].delayed,
      ).toBe(true);
      // Another worker that wakes up early observes the same cooldown.
      for (let i = 0; i < 3; i++) {
        await db.query("UPDATE innings_recaps SET due=now() WHERE innings=2");
        expect(await processRecap(db, model)).toBeUndefined();
      }
      expect(model).toHaveBeenCalledTimes(1);
      await db.query("UPDATE recap_capacity SET available_at=now()");
      await db.query(
        "UPDATE innings_recaps SET due=now() WHERE innings=2 AND due IS NOT NULL",
      );
      await processRecap(db, model);
      const stored = await recentRecaps(db, "demo");
      expect(stored.map((r) => r.through)).toEqual([31, 30]);
      expect(
        stored.every((r) => r.highlights.length === 3 && r.source === "ai"),
      ).toBe(true);
      expect(await processRecap(db, model)).toBeUndefined();
      // Same innings profile, different runs. No model call or stale facts.
      for (let i = 0; i < 30; i++) {
        await db.query("UPDATE matches SET next_due=now()");
        await advance(db, () => 0.5);
      }
      const reused = await processRecap(db, model);
      expect(reused?.recap.source).toBe("ai");
      expect(reused?.recap.summary).toContain("30/0");
      expect(reused?.recap.gameNo).toBe(2);
      expect(model).toHaveBeenCalledTimes(2);
    }),
);
