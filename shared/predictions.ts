import type { bodies } from "./contract.js";
export type PickInput = typeof bodies.predictions._output;
export const buckets = ["0-5", "6-10", "11+"] as const;
export function nextOver(
  innings: number,
  latestOver: number,
  limit: number,
  ended: boolean,
) {
  // Open the next innings during the final over, or immediately on an early finish.
  if (ended || latestOver >= limit)
    return { innings: innings === 1 ? 2 : 1, over: 1 };
  return { innings, over: latestOver + 1 };
}
export function targetGame(
  current: number,
  innings: number,
  target: { innings: number },
) {
  return current + Number(innings === 2 && target.innings === 1);
}
export function bucketFor(runs: number) {
  return buckets[runs <= 5 ? 0 : runs <= 10 ? 1 : 2];
}
export function pointsFor(bucket: PickInput["bucket"], runs: number) {
  const distance = Math.abs(
    buckets.indexOf(bucket) - buckets.indexOf(bucketFor(runs)),
  );
  return [10, 3, 0][distance];
}
export type Prediction = PickInput & {
  gameNo: number;
  state: "pending" | "scored" | "void";
  points: number | null;
  actualRuns: number | null;
};
export type Ranking = {
  userId: string;
  name: string;
  points: number;
  rank: number;
  scored: number;
  picks?: Prediction[];
};
