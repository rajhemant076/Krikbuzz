import { it, expect } from "vitest";
import {
  buckets,
  pointsFor,
  bucketFor,
  nextOver,
} from "../shared/predictions.js";
import fixture from "./fixtures.json";
it("scores every bucket and handles both boundaries", () => {
  for (const [runs, bucket] of fixture.bucketCases)
    expect(bucketFor(Number(runs))).toBe(bucket);
  expect(buckets.map((b) => [5, 6, 11].map((r) => pointsFor(b, r)))).toEqual([
    [10, 3, 0],
    [3, 10, 3],
    [0, 3, 10],
  ]);
});
it("opens the next innings or game during the final over and on early finishes", () => {
  expect(nextOver(1, 0, 5, false)).toEqual({ innings: 1, over: 1 });
  expect(nextOver(1, 1, 5, false)).toEqual({ innings: 1, over: 2 });
  expect(nextOver(1, 5, 5, false)).toEqual({ innings: 2, over: 1 });
  expect(nextOver(1, 5, 5, true)).toEqual({ innings: 2, over: 1 });
  expect(nextOver(2, 3, 5, true)).toEqual({ innings: 1, over: 1 });
  expect(nextOver(2, 5, 5, false)).toEqual({ innings: 1, over: 1 });
});
import { leaderboardSchema } from "../shared/predictions.js";
it("accepts only valid public leaderboard frames", () => {
  const row = { name: "Fan", userId: "a", rank: 1, points: 10, scored: 1 };
  const frame = { type: "leaderboard", gameNo: 1, rows: [row] };
  expect(leaderboardSchema.safeParse(frame).success).toBe(true);
  for (const patch of [
    { points: "10" },
    { rank: 0 },
    { picks: [] },
    { name: "" },
    { scored: -1 },
  ]) {
    expect(
      leaderboardSchema.safeParse({ ...frame, rows: [{ ...row, ...patch }] })
        .success,
    ).toBe(false);
  }
});
