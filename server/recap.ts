import type { Pool } from "pg";
import { z } from "zod";
import { RateLimited, type Model } from "./ai.js";
import { deliverySchema, type Delivery } from "../shared/cricket.js";
import { overs } from "../shared/contract.js";
import { recapSchema, type Recap } from "../shared/recap.js";
import { validateProse, type ProseResult } from "./prose.js";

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
  return {
    headlines,
    highlights,
    meta: {
      team,
      opponent: last.innings === 1 ? away : home,
      score: s.runs + "/" + s.wickets,
      overs: overs(s.legalBalls),
      end: s.end,
      runs: s.runs,
      wickets: s.wickets,
      legalBalls: s.legalBalls,
      target: s.target,
      margin,
      batter,
      batterRuns: runs,
      over,
      overRuns: total,
      bigHits,
      fours,
      sixes,
      boundaryRuns,
      extras,
      dots,
      dismissal: dismissal
        ? {
            bowler: dismissal.bowler,
            batter: dismissal.batter,
            over: dismissal.over,
          }
        : undefined,
    },
  };
}

type Meta = ReturnType<typeof recapFacts>["meta"];

function resultPhrase(meta: Meta) {
  const { team, opponent, runs, wickets, target, margin, end } = meta;
  if (target === null) return "set a target of " + (runs + 1) + " for " + opponent;
  if (runs >= target)
    return "won by " + (10 - wickets) + (wickets === 9 ? " wicket" : " wickets");
  if (margin === 0) return "tied the match";
  if (end === "all-out" || end === "overs" || end === "chased") {
    // A defending side wins when the chasing side falls short. The batting
    // side named by `team` here is the chasing side, so describe its result.
    return "lost by " + margin + (margin === 1 ? " run" : " runs");
  }
  return team + " fell short";
}

const categoryFor: Record<string, string> = {
  batterRuns: "batting",
  over: "over",
  overRuns: "over",
  bigHits: "over",
  fours: "boundaries",
  sixes: "boundaries",
  boundaryRuns: "boundaries",
  extras: "extras",
  dots: "dots",
  dismissalOver: "wicket",
};

function proseFacts(meta: Meta) {
  const values: Record<string, string> = {
    team: meta.team,
    opponent: meta.opponent,
    score: meta.score,
    overs: meta.overs,
    result: resultPhrase(meta),
    batter: meta.batter,
    batterRuns: String(meta.batterRuns),
    over: String(meta.over),
    overRuns: String(meta.overRuns),
    bigHits: String(meta.bigHits),
    fours: String(meta.fours),
    sixes: String(meta.sixes),
    boundaryRuns: String(meta.boundaryRuns),
    extras: String(meta.extras),
    dots: String(meta.dots),
  };
  if (meta.target !== null) {
    values.target = String(meta.target);
    values.margin = String(meta.margin);
  }
  if (meta.dismissal) {
    values.bowler = meta.dismissal.bowler;
    values.dismissed = meta.dismissal.batter;
    values.dismissalOver = String(meta.dismissal.over);
  }
  const numbers = new Set<number>([
    meta.runs,
    meta.wickets,
    meta.legalBalls,
    Math.floor(meta.legalBalls / 6),
    meta.legalBalls % 6,
    meta.batterRuns,
    meta.over,
    meta.overRuns,
    meta.bigHits,
    meta.fours,
    meta.sixes,
    meta.boundaryRuns,
    meta.extras,
    meta.dots,
    meta.margin,
    meta.runs + 1,
    10 - meta.wickets,
  ]);
  if (meta.target !== null) numbers.add(meta.target);
  if (meta.dismissal) numbers.add(meta.dismissal.over);
  const counts = {
    fours: meta.fours,
    sixes: meta.sixes,
    boundaries: meta.fours + meta.sixes,
    extras: meta.extras,
    dots: meta.dots,
    wickets: meta.wickets,
  };
  const categories: Record<
    string,
    { stats: string[]; players: string[]; available: boolean }
  > = {
    batting: {
      stats: ["batterRuns"],
      players: ["batter"],
      available: true,
    },
    over: {
      stats: ["over", "overRuns", "bigHits"],
      players: [],
      available: true,
    },
    boundaries: {
      stats: ["fours", "sixes", "boundaryRuns"],
      players: [],
      available: meta.fours + meta.sixes > 0,
    },
    extras: {
      stats: ["extras"],
      players: [],
      available: meta.extras > 0,
    },
    dots: { stats: ["dots"], players: [], available: true },
    wicket: {
      stats: ["dismissalOver"],
      players: ["bowler", "dismissed"],
      available: !!meta.dismissal,
    },
  };
  return { values, numbers, counts, categories };
}

const proseResponse = z
  .object({
    summary: z.string(),
    highlights: z.array(z.string()).length(3),
  })
  .strict();

function maskPlaceholders(raw: string) {
  return raw.replace(/\{[a-z][A-Za-z0-9]*\}/g, " ");
}

const resultWords =
  /\b(?:won|win|wins|winning|lost|lose|loses|losing|defeat|defeated|beat|beats|beaten|tied|ties|tie|chased|chase|chasing|victory|fell short|falls short|fall short)\b/i;
const boundaryWord =
  /\b(?:boundary|boundaries|four|fours|six|sixes|maximum|maximums)\b/i;
const noBoundaryWord =
  /\bno\s+(?:boundary|boundaries|four|fours|six|sixes|maximum|maximums)\b/gi;

function claimsProblem(
  raw: string,
  role: "summary" | "highlight",
  category: string | undefined,
  meta: Meta,
) {
  const text = maskPlaceholders(raw)
    .toLowerCase()
    .replace(noBoundaryWord, " ");
  if (resultWords.test(text)) return "Result words must use {result}";
  if (/\b(?:maiden|hat[- ]trick|review|reviews|drs|third umpire)\b/.test(text))
    return "Unsupported match claim";
  if (/\b(?:lbw|caught|stumped|run[- ]out|fielding|dropped|misfield)\b/.test(text))
    return "Invented dismissal or fielding detail";
  if (
    /\b(?:all[- ]out|bowled out)\b/.test(text) &&
    meta.end !== "all-out"
  )
    return "False all-out claim";
  const dismissal =
    /\b(?:wicket|wickets|out|bowled|dismissed|dismissal|departs)\b/.test(text);
  if (dismissal) {
    if (role === "summary" && !meta.wickets) return "False dismissal claim";
    if (role === "highlight" && category !== "wicket")
      return "Dismissal claim outside wicket highlight";
  }
  if (
    boundaryWord.test(text) &&
    meta.fours + meta.sixes === 0 &&
    !noBoundaryWord.test(text)
  )
    return "False boundary claim";
  if (
    /\b(?:fifty|half[- ]century)\b/.test(text) &&
    meta.batterRuns < 50
  )
    return "False fifty claim";
  if (/\b(?:century|hundred)\b/.test(text) && meta.batterRuns < 100)
    return "False century claim";
  if (
    /\b(?:hit|hits|smash|smashed|strike|struck|score|scores|scored)\s+(?:a\s+|an\s+)?four\b/.test(
      text,
    ) &&
    meta.fours === 0
  )
    return "False four claim";
  if (
    /\b(?:hit|hits|smash|smashed|strike|struck|score|scores|scored)\s+(?:a\s+|an\s+)?six\b/.test(
      text,
    ) &&
    meta.sixes === 0
  )
    return "False six claim";
  return undefined;
}

export function checkRecap(
  result: unknown,
  facts: ReturnType<typeof recapFacts>,
): { ok: true; summary: string; highlights: string[]; picks: number[] } | { ok: false; reason: string } {
  const parsed = proseResponse.safeParse(result);
  if (!parsed.success) return { ok: false, reason: "Wrong response shape" };
  const { values, numbers, counts, categories } = proseFacts(facts.meta);
  const summaryCheck = validateProse(parsed.data.summary, {
    values,
    numbers,
    counts,
    requiredAll: ["team", "result", "score"],
    minLength: 25,
    maxLength: 300,
  });
  if (!summaryCheck.ok) return summaryCheck;
  const summaryClaim = claimsProblem(
    parsed.data.summary,
    "summary",
    undefined,
    facts.meta,
  );
  if (summaryClaim) return { ok: false, reason: summaryClaim };

  const highlights: string[] = [];
  const usedCategories = new Set<string>();
  for (const raw of parsed.data.highlights) {
    const checked: ProseResult = validateProse(raw, {
      values,
      numbers,
      counts,
      minLength: 18,
      maxLength: 240,
    });
    if (!checked.ok) return checked;
    const cats = new Set(
      checked.used
        .map((name) => categoryFor[name])
        .filter((value): value is string => !!value),
    );
    if (cats.size !== 1)
      return {
        ok: false,
        reason: "Each highlight must use stat placeholders from one category",
      };
    const [category] = [...cats];
    if (!categories[category]?.available)
      return { ok: false, reason: "Highlight uses an unavailable category" };
    if (usedCategories.has(category))
      return { ok: false, reason: "Highlights must cover distinct categories" };
    const claim = claimsProblem(raw, "highlight", category, facts.meta);
    if (claim) return { ok: false, reason: claim };
    usedCategories.add(category);
    highlights.push(checked.text);
  }
  if (new Set(highlights.map((h) => h.toLowerCase())).size !== 3)
    return { ok: false, reason: "Highlights must be distinct" };
  const order = ["batting", "over", "boundaries", "extras", "dots", "wicket"];
  const picks = [...usedCategories].map((category) => order.indexOf(category));
  return { ok: true, summary: summaryCheck.text, highlights, picks };
}

const instructions =
  'You write a vivid, accurate cricket innings recap. Return only {"summary":"...","highlights":["...","...","..."]} as JSON. Use ONLY the supplied facts. Refer to every team, player, result and number only through placeholders from allowedPlaceholders, for example {team} or {score}. Never write raw digits, player/team names, URLs or invented proper nouns. Prefer placeholders for numbers; a number word is allowed only when that number appears in facts. The summary MUST include {team}, {result} and {score}, and must never use result words like won, lost, tied or chased outside {result}. Write exactly three highlights of one sentence each. Each highlight must cover a different category from categories (ignore unavailable ones) and must use at least one stat placeholder from that category; identity placeholders listed under players are optional. Do not repeat highlights, invent dismissals, fielders, speeds, streaks or statistics that are not in the facts, or use ALL CAPS emphasis. Normal sentence case only.';

// One reservation per model across both workers. The HTTP timeout is 7s.
function capacityModel(
  db: Pool,
  model: Model,
  name: string,
  retry: { at: number },
): Model {
  return async (task, text, data) => {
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
      return await model(task, text, data);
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
  plans?: { db: Pool; name: string },
): Promise<Recap> {
  const facts = recapFacts(balls, home, away);
  const last = balls.at(-1)!;
  let source: Recap["source"] = "fallback";
  let summary = facts.headlines[0];
  let highlights = facts.highlights.slice(0, 3);
  const m = facts.meta;
  // Keep compatibility with persisted v1 AI plans. Only the editorial
  // ordering may be reused. Scores and player names always come from this innings.
  const scenario = JSON.stringify(["v1", plans?.name, {
    outcome: m.target === null ? "setting" : m.runs >= m.target ? "won" : m.margin === 0 ? "tie" : "lost",
    wicket: !!m.dismissal,
    boundaries: m.fours + m.sixes === 0 ? "none" :
      (m.fours + m.sixes) * 5 >= balls.length ? "frequent" : "occasional",
  }]);
  if (model) {
    try {
      const { values, numbers, counts, categories } = proseFacts(facts.meta);
      const raw = await model("summary", instructions, {
        kind: "innings",
        facts: {
          runs: facts.meta.runs,
          wickets: facts.meta.wickets,
          legalBalls: facts.meta.legalBalls,
          target: facts.meta.target,
          margin: facts.meta.target === null ? null : facts.meta.margin,
          end: facts.meta.end,
          topBatterRuns: facts.meta.batterRuns,
          bestOver: facts.meta.over,
          bestOverRuns: facts.meta.overRuns,
          bigHits: facts.meta.bigHits,
          fours: facts.meta.fours,
          sixes: facts.meta.sixes,
          boundaryRuns: facts.meta.boundaryRuns,
          extras: facts.meta.extras,
          dots: facts.meta.dots,
          hasWicket: !!facts.meta.dismissal,
        },
        allowedPlaceholders: Object.keys(values),
        placeholderGuide: {
          team: "batting team name",
          opponent: "opposing team name",
          score: "batting team runs/wickets",
          overs: "overs faced",
          result: "complete result phrase for the batting team",
          target: "opponent target, only when chasing",
          margin: "winning or losing run margin, only when chasing",
          batter: "leading run-scorer",
          batterRuns: "leading run-scorer's runs",
          over: "highest-scoring over number",
          overRuns: "runs in that over",
          bigHits: "fours plus sixes in that over",
          fours: "total fours",
          sixes: "total sixes",
          boundaryRuns: "runs scored in fours and sixes",
          extras: "total extras",
          dots: "legal dot balls",
          bowler: "bowler who took the first wicket",
          dismissed: "batter dismissed for the first wicket",
          dismissalOver: "over of the first wicket",
        },
        categories,
        factsSummary: {
          note: "Use only placeholders; do not copy names from anywhere.",
        },
        numericFacts: {
          runs: facts.meta.runs,
          wickets: facts.meta.wickets,
          legalBalls: facts.meta.legalBalls,
          fours: facts.meta.fours,
          sixes: facts.meta.sixes,
          extras: facts.meta.extras,
          dots: facts.meta.dots,
          numbers: [...numbers],
          counts,
        },
      });
      const checked = checkRecap(raw, facts);
      if (checked.ok) {
        summary = checked.summary;
        highlights = checked.highlights;
        source = "ai";
        if (plans)
          await plans.db.query(
            "INSERT INTO recap_plans VALUES ($1,$2) ON CONFLICT(scenario) DO NOTHING",
            [scenario, { headline: 0, picks: checked.picks }],
          );
      }
    } catch {
      /* keep the scorebook version and retry later */
    }
  }
  if (model && plans && source === "fallback") {
    const saved = await plans.db.query(
      "SELECT selection FROM recap_plans WHERE scenario=$1", [scenario],
    );
    const plan = z.object({
      headline: z.int().min(0).max(1),
      picks: z.array(z.int().min(0).max(facts.highlights.length - 1))
        .length(3).refine((indices) => new Set(indices).size === 3),
    }).safeParse(saved.rows[0]?.selection);
    if (plan.success) {
      summary = facts.headlines[plan.data.headline];
      highlights = plan.data.picks.map((i) => facts.highlights[i]);
      source = "ai";
    }
  }
  return {
    type: "innings_summary",
    gameNo: last.gameNo,
    innings: last.innings,
    through: last.seq,
    source,
    summary,
    highlights,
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
  const modelName = process.env.GROQ_SUMMARY_MODEL || "openai/gpt-oss-120b";
  const recap = await compose(
    balls,
    job.home,
    job.away,
    model ? capacityModel(db, model, modelName, retry) : undefined,
    { db, name: modelName },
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
