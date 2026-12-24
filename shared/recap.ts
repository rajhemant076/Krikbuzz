import { z } from "zod";
export const recapSchema = z.object({
  type: z.literal("innings_summary"),
  gameNo: z.int().positive(),
  innings: z.int().min(1).max(2),
  through: z.int().positive(),
  source: z.enum(["ai", "fallback"]),
  summary: z.string(),
  highlights: z.array(z.string()).length(3),
});
export type Recap = z.infer<typeof recapSchema>;
export function mergeRecap(saved: Recap[], incoming: Recap) {
  if (saved.some((r) => r.through === incoming.through && r.source === "ai"))
    return saved;
  return [incoming, ...saved.filter((r) => r.through !== incoming.through)]
    .sort((a, b) => b.through - a.through)
    .slice(0, 2);
}
