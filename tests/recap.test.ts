import { it, expect, vi } from "vitest";
import { compose, processRecap, recentRecaps } from "../server/recap.js";
import { initial, generate } from "../server/cricket.js";
import { mergeRecap } from "../shared/recap.js";
import { advance } from "../server/simulator.js";
import { isolatedDatabase } from "./database.js";
import { RateLimited } from "../server/ai.js";

type RecapModelData = {
  categories: Record<string, { available: boolean }>;
};

function validRecap(data: unknown) {
  const categories = (data as RecapModelData).categories;
  const options: [string, string][] = [
    ["batting", "{batter} top-scored with {batterRuns} runs."],
    ["over", "The over {over} brought {overRuns} runs."],
    [
      "boundaries",
      "{fours} fours and {sixes} sixes contributed {boundaryRuns} runs.",
    ],
    ["extras", "The bowlers gave away {extras} extras."],
    ["dots", "There were {dots} dot balls in this innings."],
    ["wicket", "{bowler} bowled {dismissed} in over {dismissalOver}."],
  ];
  return {
    summary: "{team} {result} after making {score} in {overs} overs.",
    highlights: options
      .filter(([category]) => categories[category]?.available)
      .slice(0, 3)
      .map(([, text]) => text),
  };
}

it("writes grounded AI prose with exactly three distinct category highlights", async () => {
  const ball = generate({ ...initial(), legalBalls: 29 }, 5, 30, () => 0.9);
  const model = vi.fn(async (_task: string, _: string, data: unknown) =>
    validRecap(data),
  );
  const ai = await compose([ball], "India", "Australia", model);
  expect(model).toHaveBeenCalledTimes(1);
  expect(ai.source).toBe("ai");
  expect(ai.summary).toBe(
    "India set a target of 5 for Australia after making 4/0 in 5.0 overs.",
  );
  expect(ai.highlights).toEqual([
    ball.batter + " top-scored with 4 runs.",
    "The over 5 brought 4 runs.",
    "1 fours and 0 sixes contributed 4 runs.",
  ]);
  expect(ai.highlights).toHaveLength(3);
  expect(new Set(ai.highlights).size).toBe(3);
  expect(ai.summary + ai.highlights.join(" ")).not.toMatch(/\{|}/);
  expect(mergeRecap([ai], await compose([ball], "India", "Australia"))).toEqual(
    [ai],
  );
});

it("rejects ungrounded, invented or duplicate prose and keeps the scorebook fallback", async () => {
  const ball = generate({ ...initial(), legalBalls: 29 }, 5, 30, () => 0.9);
  const fallback = await compose([ball], "India", "Australia");
  expect(fallback.source).toBe("fallback");
  expect(fallback.summary).toContain("Australia need 5");
  expect(fallback.highlights).toHaveLength(3);
  expect(fallback.highlights[2]).toBe(
    "1 four accounted for 4 of 4 runs.",
  );

  const valid = (data: unknown) => validRecap(data);
  const invalids = [
    // Legacy index-selection protocol is no longer accepted as AI prose.
    async () => ({ headline: 1, picks: [2, 1, 0] }),
    async (_: string, __: string, data: unknown) => ({
      ...valid(data),
      summary:
        "{team} {result} after making {score} in {overs} overs and 30 balls.",
    }),
    async (_: string, __: string, data: unknown) => ({
      ...valid(data),
      summary: "{team} {result} after making {score} in {overs} overs by {unknown}.",
    }),
    async (_: string, __: string, data: unknown) => ({
      ...valid(data),
      summary: "{team} {result} after making {score} in {overs} overs with three wickets.",
    }),
    async (_: string, __: string, data: unknown) => ({
      ...valid(data),
      summary:
        "{team} {result} and won after making {score} in {overs} overs.",
    }),
    async (_: string, __: string, data: unknown) => ({
      ...valid(data),
      highlights: [
        "{batter} top-scored with {batterRuns} runs.",
        "{batter} contributed {batterRuns} runs for {team}.",
        "The over {over} brought {overRuns} runs.",
      ],
    }),
    async (_: string, __: string, data: unknown) => ({
      ...valid(data),
      highlights: [
        "{batter} top-scored with {batterRuns} runs.",
        "The over {over} brought {overRuns} runs.",
        "{bowler} bowled {dismissed} in over {dismissalOver}.",
      ],
    }),
    async (_: string, __: string, data: unknown) => ({
      ...valid(data),
      highlights: [
        "{batter} top-scored with {batterRuns} runs.",
        "The over {over} brought {overRuns} runs.",
        "There were {fours} fours and three sixes in the innings.",
      ],
    }),
  ];
  for (const model of invalids) {
    const recap = await compose([ball], "India", "Australia", model);
    expect(recap).toEqual(fallback);
  }
});

it.skipIf(!process.env.TEST_DATABASE_URL)(
  "claims each innings once across workers, reserves model capacity, persists fallback and retries",
  async () =>
    isolatedDatabase(async (db) => {
      const model = vi.fn(async (_task: string, _: string, data: unknown) =>
        validRecap(data),
      );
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
      // Another worker that wakes up early observes the same capacity cooldown.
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
        stored.every(
          (r) =>
            r.highlights.length === 3 &&
            r.source === "ai" &&
            new Set(r.highlights).size === 3,
        ),
      ).toBe(true);
      expect(await processRecap(db, model)).toBeUndefined();
      // A new game gets freshly generated prose for its own facts.
      for (let i = 0; i < 30; i++) {
        await db.query("UPDATE matches SET next_due=now()");
        await advance(db, () => 0.5);
      }
      await db.query("UPDATE recap_capacity SET available_at=now()");
      const fresh = await processRecap(db, model);
      expect(fresh?.recap.source).toBe("ai");
      expect(fresh?.recap.summary).toContain("30/0");
      expect(fresh?.recap.gameNo).toBe(2);
      expect(model).toHaveBeenCalledTimes(3);
      // The two setting innings have identical profiles but different scores.
      // Reuse the AI's category selection, never the old 0/0 score.
      await db.query("UPDATE innings_recaps SET due=now(), recap=NULL WHERE seq=61");
      const recovered = await processRecap(db, async () => {
        throw new RateLimited(Date.now() + 3600000);
      });
      expect(recovered?.recap.source).toBe("ai");
      expect(recovered?.recap.summary).toContain("30/0");
      expect(new Set(recovered?.recap.highlights).size).toBe(3);
    }),
  15000,
);
