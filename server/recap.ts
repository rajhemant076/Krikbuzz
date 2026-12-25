import type { Pool } from "pg";
import { z } from "zod";
import type { Model } from "./ai.js";
import { deliverySchema, type Delivery } from "../shared/cricket.js";
import { overs } from "../shared/contract.js";
import { recapSchema, type Recap } from "../shared/recap.js";

export function recapFacts(balls: Delivery[], home: string, away: string) {
  const last = balls.at(-1);
  if (
    !last?.scoreAfter.end ||
    balls.some((b) => b.gameNo !== last.gameNo || b.innings !== last.innings)
  )
    throw Error("Expected one finished innings");
  const s = last.scoreAfter;
  const team = last.innings === 1 ? home : away;
  const totals = new Map<string, number>(),
    byOver = new Map<number, number>();
  let extras = 0,
    fours = 0,
    sixes = 0,
    dots = 0;
  for (const b of balls) {
    totals.set(b.batter, (totals.get(b.batter) ?? 0) + b.batRuns);
    byOver.set(b.over, (byOver.get(b.over) ?? 0) + b.runs);
    extras += b.extras;
    if (b.batRuns === 4) fours++;
    if (b.batRuns === 6) sixes++;
    if (b.legal && !b.runs) dots++;
  }
  const [batter, runs] = [...totals].sort((a, b) => b[1] - a[1])[0];
  const [over, total] = [...byOver].sort((a, b) => b[1] - a[1])[0];
  const margin = (s.target ?? 0) - s.runs - 1;
  const result =
    s.target === null
      ? away + " need " + (s.runs + 1) + " to win."
      : s.runs >= s.target
        ? team +
          " won by " +
          (10 - s.wickets) +
          " " +
          (s.wickets === 9 ? "wicket." : "wickets.")
        : margin === 0
          ? "Match tied."
          : home + " won by " + margin + (margin === 1 ? " run." : " runs.");
  const score =
    team +
    " finished on " +
    s.runs +
    "/" +
    s.wickets +
    " after " +
    overs(s.legalBalls) +
    (s.legalBalls === 6 ? " over." : " overs.");
  const highlights = [
    batter + " scored " + runs + (runs === 1 ? " run." : " runs."),
    "Over " + over + " yielded " + total + (total === 1 ? " run." : " runs."),
    "Boundaries · " +
      fours +
      (fours === 1 ? " four" : " fours") +
      " and " +
      sixes +
      (sixes === 1 ? " six." : " sixes."),
    "Extras contributed " + extras + (extras === 1 ? " run." : " runs."),
    dots +
      (dots === 1 ? " legal delivery" : " legal deliveries") +
      " without a run.",
  ];
  const dismissal = balls.find((b) => b.wicket);
  if (dismissal)
    highlights.push(
      dismissal.bowler +
        " bowled " +
        dismissal.batter +
        " in over " +
        dismissal.over +
        ".",
    );
  const headlines = [score + " " + result, result + " " + score];
  return { headlines, highlights };
}

export async function compose(
  balls: Delivery[],
  home: string,
  away: string,
  model?: Model,
): Promise<Recap> {
  const facts = recapFacts(balls, home, away);
  const last = balls.at(-1)!;
  let headline = 0,
    picks = [0, 1, 2],
    source: Recap["source"] = "fallback";
  if (model) {
    try {
      const raw = await model(
        "summary",
        'Edit the cricket innings recap. Pick the best headline and rank three distinct, most newsworthy highlights. Prefer a wicket or decisive over to routine extras. Use only zero-based array indices. Return {"headline":0,"picks":[0,1,2]} as JSON.',
        facts,
      );
      const choice = z
        .object({
          headline: z.int().min(0).max(1),
          picks: z
            .array(
              z
                .int()
                .min(0)
                .max(facts.highlights.length - 1),
            )
            .length(3),
        })
        .strict()
        .parse(raw);
      if (new Set(choice.picks).size === 3) {
        headline = choice.headline;
        picks = choice.picks;
        source = "ai";
      }
    } catch {
      /* keep the scorebook version and retry later */
    }
  }
  return {
    type: "innings_summary",
    gameNo: last.gameNo,
    innings: last.innings,
    through: last.seq,
    source,
    summary: facts.headlines[headline],
    highlights: picks.map((i) => facts.highlights[i]),
  };
}

export async function recentRecaps(db: Pool, id: string) {
  const { rows } = await db.query(
    "SELECT recap FROM innings_recaps WHERE match_id=$1 AND recap IS NOT NULL ORDER BY seq DESC LIMIT 2",
    [id],
  );
  return rows.map((row) => recapSchema.parse(row.recap));
}

export async function processRecap(db: Pool, model?: Model) {
  const {
    rows: [job],
  } = await db.query(`
 WITH pending AS (
 SELECT match_id,seq FROM innings_recaps WHERE due<=clock_timestamp()
 ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE innings_recaps i SET due=clock_timestamp()+interval '20 seconds',attempts=i.attempts+1
 FROM pending p JOIN matches m ON m.id=p.match_id
 WHERE i.match_id=p.match_id AND i.seq=p.seq
 RETURNING i.*,m.home,m.away`);
  if (!job) return;
  const { rows } = await db.query(
    "SELECT event FROM balls WHERE match_id=$1 AND event->>'gameNo'=$2 AND event->>'innings'=$3 AND seq<=$4 ORDER BY seq",
    [job.match_id, job.game_no, job.innings, job.seq],
  );
  const recap = await compose(
    rows.map((row) => deliverySchema.parse(row.event)),
    job.home,
    job.away,
    model,
  );
  const complete = recap.source === "ai" || !model || job.attempts >= 3;
  const saved = await db.query(
    `UPDATE innings_recaps SET recap=$3, due=CASE WHEN $4 THEN NULL ELSE due END
 WHERE match_id=$1 AND seq=$2 AND attempts=$5 AND due IS NOT NULL`,
    [job.match_id, job.seq, recap, complete, job.attempts],
  );
  if (saved.rowCount) return { id: job.match_id, recap };
}

export function recapWorker(
  db: Pool,
  model: Model | undefined,
  publish: (id: string, r: Recap) => void,
) {
  let stopped = false,
    timer: NodeJS.Timeout,
    active: Promise<void> | undefined;
  function run() {
    active = processRecap(db, model)
      .then((result) => {
        if (result) publish(result.id, result.recap);
      })
      .catch(() => console.warn("Innings summary unavailable"))
      .finally(() => {
        if (!stopped) timer = setTimeout(run, 1000);
      });
  }
  return {
    run,
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await active;
    },
  };
}
