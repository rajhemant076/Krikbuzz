import { z } from "zod";
import type { Pool } from "pg";
import type { Model } from "./ai.js";
import type { Delivery } from "../shared/cricket.js";
import type { SideEvent } from "../shared/chat.js";
import { descriptions } from "../shared/commentary.js";

function supported(line: string, choices: string[]) {
  return openings.some((start) =>
    choices.some((clause) =>
      closings.some(
        (end) => [start, clause, end].filter(Boolean).join(" ") === line,
      ),
    ),
  );
}

// Older builds persisted the verified AI line, but not the original template.
// Never use event.commentary here: that field also contains non-AI fallbacks.
async function historicalTemplates(db: Pool, b: Delivery, choices: string[]) {
  const { rows } = await db.query<{ line: string; event: Delivery }>(
    `
    SELECT c.line,b.event FROM commentary c JOIN balls b USING(match_id,seq)
    WHERE c.line IS NOT NULL AND b.event->>'batRuns'=$1
      AND b.event->>'wicket'=$2 AND (b.event->>'extra') IS NOT DISTINCT FROM $3::text
    ORDER BY c.seq DESC LIMIT 24`,
    [b.batRuns, b.wicket, b.extra],
  );
  const variants = new Set<string>();
  for (const { line, event } of rows) {
    const template = line
      .replaceAll(event.batter, "{batter}")
      .replaceAll(event.bowler, "{bowler}")
      .replaceAll(
        event.scoreAfter.runs + "/" + event.scoreAfter.wickets,
        "{score}",
      );
    if (supported(template, choices)) variants.add(template);
    if (variants.size === 3) break;
  }
  return [...variants];
}

// Generate only from allowed clauses. The player names are inserted locally
// so recurring outcomes can reuse a model-generated line without another call.
export function narrator(model: Model, db?: Pool) {
  const cache = new Map<string, string[]>();
  const pending = new Map<string, Promise<string[]>>();
  return async (b: Delivery) => {
    const choices = descriptions({
      ...b,
      batter: "{batter}",
      bowler: "{bowler}",
    });
    const key = JSON.stringify(choices);
    async function load() {
      const stored =
        db &&
        (
          await db.query(
            "SELECT variants FROM commentary_templates WHERE outcome=$1",
            [key],
          )
        ).rows[0];
      const recovered =
        db && !stored ? await historicalTemplates(db, b, choices) : [];
      const result =
        stored || recovered.length
          ? { lines: stored?.variants ?? recovered }
          : await model(
              "commentary",
              'Write two or three punchy one-line cricket commentary variations using only the supplied facts. Compose each with one supplied opening (optional), one exact delivery clause, and one optional closing. Separate parts with one space. Preserve placeholders and punctuation. Vary the combinations. Return {"lines":["...","..."]}.',
              {
                runs: b.runs,
                batRuns: b.batRuns,
                extra: b.extra,
                wicket: b.wicket,
                clauses: choices,
                openings,
                closings,
              },
            );
      const parsed = z
        .object({ lines: z.array(z.string()).min(1).max(3) })
        .parse(result);
      let lines = parsed.lines.filter((line) => supported(line, choices));
      if (!lines.length) throw Error("Ungrounded commentary");
      lines = lines.map((line) => {
        const [opening, clause] = line.split(" — ");
        if (!clause) return line;
        const repeatsPlayer = ["{bowler}", "{batter}"].some(
          (name) => opening.includes(name) && clause.includes(name),
        );
        return repeatsPlayer ? clause : line;
      });
      if (db && !stored)
        await db.query(
          "INSERT INTO commentary_templates(outcome,variants) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [key, JSON.stringify(lines)],
        );
      cache.set(key, lines);
      return lines;
    }
    let lines = cache.get(key);
    if (!lines) {
      const work =
        pending.get(key) ?? load().finally(() => pending.delete(key));
      pending.set(key, work);
      lines = await work;
    }
    return lines[b.seq % lines.length]
      .replaceAll("{score}", b.scoreAfter.runs + "/" + b.scoreAfter.wickets)
      .replaceAll("{batter}", b.batter)
      .replaceAll("{bowler}", b.bowler);
  };
}
const openings = ["", "{bowler} to {batter} —", "From {bowler} —"];
// Context stays outside the reusable template. No score or target can leak
// from a previous game into this delivery.
type OverBall = Pick<Delivery, "runs" | "batRuns" | "wicket" | "legal">;
function overNote(over: OverBall[], number: number) {
  if (over.filter((b) => b.legal).length !== 6) return "";
  const runs = over.reduce((total, b) => total + b.runs, 0);
  const wickets = over.filter((b) => b.wicket).length;
  const result =
    runs +
    (runs === 1 ? " run" : " runs") +
    (wickets
      ? " and " + wickets + (wickets === 1 ? " wicket" : " wickets")
      : "");
  return " Over " + number + " ends with " + result + ".";
}
export function matchLine(
  line: string,
  b: Delivery,
  limit: number,
  previous: OverBall[] = [],
) {
  const s = b.scoreAfter;
  const endOver = b.legal && s.legalBalls % 6 === 0;
  const summary = endOver ? overNote([...previous, b], b.over) : "";
  if (s.end) {
    const base = line
      .replace(
        /Free hit to follow\.|Free hit coming up after a no-ball from (.+)\./,
        (_, bowler) => (bowler ? "No-ball from " + bowler + "." : ""),
      )
      .trim();
    if (s.end === "chased") return base + summary + " Target reached!";
    if (s.target !== null)
      return (
        base +
        summary +
        (s.target === s.runs + 1 ? " Match tied." : " The chase falls short.")
      );
    return base + summary + " Target set at " + (s.runs + 1) + ".";
  }
  if (
    s.target !== null &&
    (b.runs >= 4 || b.wicket || endOver || limit * 6 - s.legalBalls <= 6)
  ) {
    const left = limit * 6 - s.legalBalls;
    return (
      line +
      summary +
      " " +
      (s.target - s.runs) +
      " needed from " +
      left +
      (left === 1 ? " ball." : " balls.")
    );
  }
  if (endOver) return line + (summary || " End of over " + b.over + ".");
  if (b.extra === "wide" && s.freeHit)
    return line + " The free hit carries over.";
  if (
    !b.extra &&
    s.runs >= 50 &&
    Math.floor(s.runs / 50) > Math.floor((s.runs - b.runs) / 50)
  )
    return line + " The team reaches " + Math.floor(s.runs / 50) * 50 + ".";
  const last = previous.at(-1);
  if (last && last.batRuns >= 4 && b.batRuns >= 4)
    return (
      line +
      " Back-to-back boundaries bring " +
      (last.batRuns + b.batRuns) +
      " runs."
    );
  if (last?.wicket && b.wicket) return line + " Two wickets in two balls!";
  if (b.legal && !b.runs && !b.wicket) {
    let dots = 1;
    for (let i = previous.length - 1; i >= 0; i--) {
      const prior = previous[i];
      if (!prior.legal || prior.wicket || prior.runs) break;
      dots++;
    }
    if (dots >= 3) return line + " " + dots + " dot balls in a row.";
  }
  return line;
}
const closings = [
  "",
  "That makes it {score}.",
  "The score is {score}.",
  "It's {score}.",
];
export function commentaryWorker(
  db: Pool,
  model: Model,
  publish: (
    id: string,
    event: Extract<SideEvent, { type: "commentary" }>,
  ) => void,
) {
  const generate = narrator(model, db);
  let stopping = false;
  let timer: NodeJS.Timeout;
  let active: Promise<void> | undefined;
  async function drain() {
    const { rows } = await db.query<{
      match_id: string;
      seq: number;
      event: Delivery;
      attempts: number;
      recent: boolean;
      overs_limit: number;
    }>(`
 WITH jobs AS (
 SELECT match_id,seq FROM commentary WHERE line IS NULL AND due<=clock_timestamp()
 ORDER BY seq DESC LIMIT 24 FOR UPDATE SKIP LOCKED)
 UPDATE commentary c SET attempts=c.attempts+1,due=clock_timestamp()+interval '15 seconds'
 FROM jobs j JOIN balls b USING(match_id,seq) JOIN matches m ON m.id=j.match_id
 WHERE c.match_id=j.match_id AND c.seq=j.seq RETURNING c.match_id,c.seq,c.attempts,b.event,m.overs_limit,c.seq>m.last_seq-12 AS recent`);
    await Promise.all(
      rows.map(async (job) => {
        try {
          // Only already-played deliveries in this over, even on delayed retries.
          const b = job.event;
          const { rows: previous } = await db.query<OverBall>(
            `SELECT runs,wicket,legal,(event->>'batRuns')::int AS "batRuns"
             FROM balls WHERE match_id=$1 AND event->>'gameNo'=$2
             AND event->>'innings'=$3 AND event->>'over'=$4 AND seq<$5 ORDER BY seq`,
            [job.match_id, b.gameNo, b.innings, b.over, b.seq],
          );
          const line = matchLine(
            await generate(job.event),
            job.event,
            job.overs_limit,
            previous,
          );
          const updated = await db.query(
            "UPDATE commentary SET line=$3 WHERE match_id=$1 AND seq=$2 AND line IS NULL",
            [job.match_id, job.seq, line],
          );
          if (updated.rowCount && job.recent)
            publish(job.match_id, {
              type: "commentary",
              ballSeq: job.seq,
              commentary: line,
              source: "ai",
            });
        } catch {
          // Limit retries per job, never permanently abandon a delivery.
          await db.query(
            "UPDATE commentary SET due=clock_timestamp()+$4*interval '1 second' WHERE match_id=$1 AND seq=$2 AND attempts=$3 AND line IS NULL",
            [
              job.match_id,
              job.seq,
              job.attempts,
              Math.min(300, 5 * 2 ** Math.min(job.attempts - 1, 6)),
            ],
          );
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
