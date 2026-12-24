import { z } from "zod";
import { inningsState } from "./cricket.js";
export const cursor = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.int().nonnegative());
const count = z.int().nonnegative();
export const matchSchema = z.object({
  id: z.string(),
  home: z.string(),
  away: z.string(),
  status: z.enum(["waiting", "live", "finished"]),
  lastSeq: count,
  runs: count,
  wickets: count,
  legalBalls: count,
  innings: z.int().positive(),
  oversLimit: z.int().positive(),
  gameNo: z.int().positive().optional(),
  target: z.int().positive().nullable().optional(),
  end: inningsState.shape.end.optional(),
  runRate: z.number().optional(),
  predictionTarget: z
    .object({ innings: z.int().positive(), over: z.int().positive() })
    .nullable()
    .optional(),
});
export type Match = z.infer<typeof matchSchema>;
export const ballSchema = z.object({
  type: z.literal("ball"),
  seq: z.int().positive(),
  runs: count,
  legal: z.boolean(),
  wicket: z.boolean(),
});
const login = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(1).max(128),
});
export const bodies = {
  signup: login
    .extend({
      name: z.string().trim().min(1).max(80),
      password: z.string().min(8).max(128),
    })
    .strict(),
  login,
  predictions: z.object({
    innings: z.int().positive(),
    over: z.int().positive(),
    bucket: z.enum(["0-5", "6-10", "11+"]),
  }),
  chat: z.object({
    text: z
      .string()
      .trim()
      .min(1)
      .max(400)
      .refine((t) => !t.includes("\0")),
  }),
  ask: z.object({ question: z.string().trim().min(1).max(280) }),
};
export const overs = (legal: number) =>
  Math.floor(legal / 6) + "." + (legal % 6);
