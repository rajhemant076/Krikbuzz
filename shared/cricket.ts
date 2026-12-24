import { z } from "zod";
const natural = z.int().nonnegative();
export const inningsState = z.object({
  gameNo: z.int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  runs: natural,
  wickets: natural.max(10),
  legalBalls: natural,
  striker: natural,
  partner: natural,
  target: z.int().positive().nullable(),
  freeHit: z.boolean(),
  end: z.enum(["overs", "all-out", "chased"]).nullable(),
});
export type State = z.infer<typeof inningsState>;
export const deliverySchema = z.object({
  type: z.literal("ball"),
  seq: z.int().positive(),
  createdAtMs: natural,
  gameNo: z.int().positive(),
  innings: z.int().positive(),
  over: z.int().positive(),
  batter: z.string(),
  nonStriker: z.string(),
  bowler: z.string(),
  batRuns: natural,
  extras: natural,
  extra: z.enum(["wide", "no-ball"]).nullable(),
  runs: natural,
  legal: z.boolean(),
  wicket: z.boolean(),
  scoreAfter: inningsState,
  commentary: z.string().optional(),
  source: z.enum(["ai", "fallback"]).optional(),
});
export type Delivery = z.infer<typeof deliverySchema>;
export function runRate(runs: number, legal: number) {
  return legal ? Number(((runs * 6) / legal).toFixed(2)) : 0;
}
