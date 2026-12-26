import type { Pool } from "pg";
import { z } from "zod";
import { RateLimited, type Model } from "./ai.js";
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
  const boundaryRuns = fours * 4 + sixes * 6;
  const inOver = balls.filter((b) => b.over === over);
  const bigHits = inOver.filter(
    (b) => b.batRuns === 4 || b.batRuns === 6,
  ).length;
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
    (s.end === "all-out"
      ? " were bowled out for "
      : s.end === "chased"
        ? " completed the chase at "
        : " finished on ") +
    s.runs +
    "/" +
    s.wickets +
    " after " +
    overs(s.legalBalls) +
    (s.legalBalls === 6 ? " over." : " overs.");
  const highlights = [
    runs === 0
      ? "No batter scored off the bat."
      : batter +
        (runs * 2 > s.runs
          ? " supplied more than half the total with "
          : " scored ") +
        runs +
        (runs === 1 ? " run." : " runs."),
    "Over " +
      over +
      (total >= 11 ? " produced a burst of " : " yielded ") +
      total +
      (total === 1 ? " run" : " runs") +
      (bigHits >= 2 ? ", including " + bigHits + " boundaries." : "."),
    boundaryRuns === 0
      ? "No fours or sixes in this innings."
      : [
          fours ? fours + (fours === 1 ? " four" : " fours") : "",
          sixes ? sixes + (sixes === 1 ? " six" : " sixes") : "",
        ]
          .filter(Boolean)
          .join(" and ") +
        " accounted for " +
        boundaryRuns +
        " of " +
        s.runs +
        " runs.",
    extras === 0
      ? "The bowlers conceded no extras."
      : "Extras contributed " + extras + (extras === 1 ? " run." : " runs."),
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

function selection(count: number) {
  return z
    .object({
      headline: z.int().min(0).max(1),
      picks: z
        .array(
          z
            .int()
            .min(0)
            .max(count - 1),
        )
        .length(3)
        .refine((values) => new Set(values).size === 3),
    })
    .strict();
}

// A plan describes an editorial ordering for a specific kind of innings.
// Validate both cached and newly generated indices against today's candidates.
function planModel(
  db: Pool,
  model: Model,
  balls: Delivery[],
  retry: { at: number },
): Model {
  const s = balls.at(-1)!.scoreAfter;
  const outcome =
    s.target === null
      ? "setting"
      : s.runs >= s.target
        ? "won"
        : s.runs === s.target - 1
          ? "tie"
          : "lost";
  const boundaries = balls.filter(
    (b) => b.batRuns === 4 || b.batRuns === 6,
  ).length;
  const profile = {
    outcome,
    wicket: balls.some((b) => b.wicket),
    boundaries:
      boundaries === 0
        ? "none"
        : boundaries * 5 >= balls.length
          ? "frequent"
          : "occasional",
  };
  const name = process.env.GROQ_SUMMARY_MODEL || "openai/gpt-oss-120b";
  const scenario = JSON.stringify(["v1", name, profile]);
  return async (task, instructions, data) => {
    const schema = selection(profile.wicket ? 6 : 5);
    const saved = await db.query(
      "SELECT selection FROM recap_plans WHERE scenario=$1",
      [scenario],
    );
    const cached = schema.safeParse(saved.rows[0]?.selection);
    if (cached.success) return cached.data;
    // One reservation per model across both workers. The HTTP timeout is 7s.
    const claim = await db.query(
      `INSERT INTO recap_capacity VALUES ($1,clock_timestamp()+interval '8 seconds')
      ON CONFLICT(model) DO UPDATE SET available_at=excluded.available_at
      WHERE recap_capacity.available_at<=clock_timestamp() RETURNING available_at`,
      [name],
    );
    if (!claim.rowCount) {
      const gate = await db.query(
        "SELECT available_at FROM recap_capacity WHERE model=$1",
        [name],
      );
      retry.at = gate.rows[0].available_at.getTime();
      throw new RateLimited(retry.at);
    }
    try {
      const plan = schema.parse(
        await model(task, instructions, { ...(data as object), profile }),
      );
      await db.query(
        `INSERT INTO recap_plans VALUES ($1,$2)
        ON CONFLICT(scenario) DO UPDATE SET selection=excluded.selection`,
        [scenario, plan],
      );
      return plan;
    } catch (error) {
      if (error instanceof RateLimited) {
        retry.at = error.until;
        await db.query(
          "UPDATE recap_capacity SET available_at=greatest(available_at,$2) WHERE model=$1",
          [name, new Date(error.until)],
        );
      }
      throw error;
    }
  };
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
        'Choose a reusable editorial plan for cricket innings matching this profile. Given example facts, select a headline order and rank three distinct highlight categories (top batter, biggest over, boundaries, extras, dots, and wicket if present). Prefer decisive events. Use only zero-based array indices. Return {"headline":0,"picks":[0,1,2]} as JSON.',
        facts,
      );
      const choice = selection(facts.highlights.length).parse(raw);
      headline = choice.headline;
      picks = choice.picks;
      source = "ai";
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
 ORDER BY (recap IS NULL) DESC,due LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE innings_recaps i SET due=clock_timestamp()+interval '20 seconds',attempts=i.attempts+1
 FROM pending p JOIN matches m ON m.id=p.match_id
 WHERE i.match_id=p.match_id AND i.seq=p.seq
 RETURNING i.*,m.home,m.away`);
  if (!job) return;
  const { rows } = await db.query(
    "SELECT event FROM balls WHERE match_id=$1 AND event->>'gameNo'=$2 AND event->>'innings'=$3 AND seq<=$4 ORDER BY seq",
    [job.match_id, job.game_no, job.innings, job.seq],
  );
  const balls = rows.map((row) => deliverySchema.parse(row.event));
  const retry = { at: 0 };
  const recap = await compose(
    balls,
    job.home,
    job.away,
    model ? planModel(db, model, balls, retry) : undefined,
  );
  const complete = recap.source === "ai" || !model;
  const due = complete
    ? null
    : new Date(
        Math.max(
          retry.at,
          Date.now() +
            Math.min(900, 20 * 2 ** Math.min(6, job.attempts - 1)) * 1000,
        ),
      );
  const saved = await db.query(
    `UPDATE innings_recaps SET recap=$3, due=$4
 WHERE match_id=$1 AND seq=$2 AND attempts=$5 AND due IS NOT NULL`,
    [job.match_id, job.seq, recap, due, job.attempts],
  );
  if (saved.rowCount && (!job.recap || complete))
    return { id: job.match_id, recap };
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
