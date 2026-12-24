import { z } from "zod";
import type { Pool } from "pg";
import type { Model } from "./ai.js";
import type { Delivery } from "../shared/cricket.js";
import type { SideEvent } from "../shared/chat.js";
import { descriptions } from "../shared/commentary.js";

// Generate only from allowed clauses. The player names are inserted locally
// so recurring outcomes can reuse a model-generated line without another call.
export function narrator(model: Model) {
  const cache = new Map<string, string[]>();
  return async (b: Delivery) => {
    const choices = descriptions({
      ...b,
      batter: "{batter}",
      bowler: "{bowler}",
    });
    const key = JSON.stringify(choices);
    let lines = cache.get(key);
    if (!lines) {
      const result = await model(
        "commentary",
        'Compose short cricket commentary for this delivery in two or three variations. Use the exact clauses provided, in your preferred order. Preserve placeholders and punctuation. Return {"lines":["...","..."]}.',
        {
          runs: b.runs,
          batRuns: b.batRuns,
          extra: b.extra,
          wicket: b.wicket,
          clauses: choices,
        },
      );
      const parsed = z
        .object({ lines: z.array(z.string()).min(1).max(3) })
        .parse(result);
      lines = parsed.lines.filter((line) => choices.includes(line));
      if (!lines.length) throw Error("Ungrounded commentary");
      cache.set(key, lines);
    }
    return lines[b.seq % lines.length]
      .replaceAll("{batter}", b.batter)
      .replaceAll("{bowler}", b.bowler);
  };
}
export function commentaryWorker(
  db: Pool,
  model: Model,
  publish: (id: string, event: SideEvent) => void,
) {
  const generate = narrator(model);
  let stopping = false;
  let timer: NodeJS.Timeout;
  let active: Promise<void> | undefined;
  let pauseUntil = 0;
  async function drain() {
    if (pauseUntil > Date.now()) return;
    const { rows } = await db.query<{
      match_id: string;
      seq: number;
      event: Delivery;
    }>(`
 WITH jobs AS (
 SELECT match_id,seq FROM commentary WHERE line IS NULL AND attempts<3 AND due<=clock_timestamp()
 ORDER BY due LIMIT 2 FOR UPDATE SKIP LOCKED)
 UPDATE commentary c SET attempts=c.attempts+1,due=clock_timestamp()+interval '15 seconds'
 FROM jobs j JOIN balls b USING(match_id,seq)
 WHERE c.match_id=j.match_id AND c.seq=j.seq RETURNING c.match_id,c.seq,b.event`);
    await Promise.all(
      rows.map(async (job) => {
        try {
          const line = await generate(job.event);
          const updated = await db.query(
            "UPDATE commentary SET line=$3 WHERE match_id=$1 AND seq=$2 AND line IS NULL",
            [job.match_id, job.seq, line],
          );
          if (updated.rowCount)
            publish(job.match_id, {
              type: "commentary",
              ballSeq: job.seq,
              commentary: line,
              source: "ai",
            });
        } catch {
          pauseUntil = Date.now() + 5000;
        }
      }),
    );
  }
  function run() {
    active = drain()
      .catch(() => console.warn("Commentary queue unavailable"))
      .finally(() => {
        if (!stopping) timer = setTimeout(run, 500);
      });
  }
  return {
    run,
    async stop() {
      stopping = true;
      clearTimeout(timer);
      await active;
    },
  };
}
