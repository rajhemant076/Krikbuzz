import type { Pool } from "pg";
import { RateLimited, type Model } from "./ai.js";
import type { Delivery } from "../shared/cricket.js";
import type { SideEvent } from "../shared/chat.js";
import { overs } from "../shared/contract.js";
import { descriptions } from "../shared/commentary.js";
import { validateProse } from "./prose.js";

export type OverBall = Pick<Delivery, "runs" | "batRuns" | "wicket" | "legal">;

export type CommentaryContext = {
  home?: string;
  away?: string;
  oversLimit?: number;
  previous?: OverBall[];
};

const commentaryInstructions =
  'You are a lively cricket commentary writer. Write ONE fresh, vivid line (at most 240 characters) about ONLY this delivery. Refer to people and values only through placeholders listed in allowedPlaceholders: {batter}, {bowler}, {nonStriker}, {team}, {opponent}, {score}, {overs}, {target}, {needed}, {ballsLeft}. Include at least one of {batter}, {bowler} or {nonStriker}. Use normal sentence case and do not write ALL CAPS except cricketing words like FOUR or SIX. Do not write digits. A number word is allowed only when that number appears in the supplied facts. Never invent names, fielders, dismissal types, speeds, streaks, results or statistics. Mention a wide, no-ball, free hit, dot ball, boundary or wicket only when the facts for this ball confirm it. Do not mention result words, maidens, hat-tricks, reviews or fielding. Focus on this ball; the server appends verified over, streak, chase and result notes afterwards. Return {"line":"..."} as JSON.';

function ballFacts(b: Delivery, context: CommentaryContext) {
  const s = b.scoreAfter;
  const team = b.innings === 1 ? context.home : context.away;
  const opponent = b.innings === 1 ? context.away : context.home;
  const needed =
    s.target !== null && !s.end ? Math.max(0, s.target - s.runs) : null;
  const ballsLeft =
    context.oversLimit && !s.end
      ? Math.max(0, context.oversLimit * 6 - s.legalBalls)
      : null;
  const placeholders: Record<string, string | undefined> = {
    batter: b.batter,
    bowler: b.bowler,
    nonStriker: b.nonStriker,
    team,
    opponent,
    score: s.runs + "/" + s.wickets,
    overs: overs(s.legalBalls),
    target: s.target === null ? undefined : String(s.target),
    needed: needed === null ? undefined : String(needed),
    ballsLeft: ballsLeft === null ? undefined : String(ballsLeft),
  };
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(placeholders))
    if (value !== undefined) values[key] = value;
  const numbers = new Set<number>([
    b.batRuns,
    b.runs,
    b.extras,
    s.runs,
    s.wickets,
    s.legalBalls,
    b.over,
    b.innings,
    Math.floor(s.legalBalls / 6),
    s.legalBalls % 6,
  ]);
  if (s.target !== null) numbers.add(s.target);
  if (needed !== null) numbers.add(needed);
  if (ballsLeft !== null) numbers.add(ballsLeft);
  const facts = {
    kind: "delivery",
    batter: "{batter}",
    bowler: "{bowler}",
    nonStriker: "{nonStriker}",
    ...(team ? { team: "{team}" } : {}),
    ...(opponent ? { opponent: "{opponent}" } : {}),
    batRuns: b.batRuns,
    runs: b.runs,
    extras: b.extras,
    extra: b.extra,
    wicket: b.wicket,
    legal: b.legal,
    over: b.over,
    innings: b.innings,
    score: { runs: s.runs, wickets: s.wickets },
    overs: overs(s.legalBalls),
    target: s.target,
    needed,
    ballsLeft,
    end: s.end,
    freeHit: s.freeHit,
    allowedPlaceholders: Object.keys(values),
  };
  return { facts, values, numbers };
}

function claimProblem(raw: string, b: Delivery, context: CommentaryContext) {
  const text = raw.toLowerCase();
  const s = b.scoreAfter;
  const previous = context.previous ?? [];
  if (/\bchas(?:e|ing)\b/.test(text) && s.target === null) return "chase claim";
  // The simulator records outcomes, not pitch length, shot selection,
  // trajectory, timing or field positions. Even a real four gives no
  // evidence that the batter drove a short ball through a particular gap.
  if (/\b(?:short|full|length|bouncer|yorker|toss|seam|spin|swing|pace|slow|fast|slower|quicker|pitched|off[- ]side|leg[- ]side|covers?|midwicket|third man|fine leg|long[- ](?:on|off)|square leg|gap|ropes?|stands|fielder|edge[ds]?|driv(?:e[sn]?|ing)|drove|pull(?:s|ed)?|sweep[s]?|swept|cut[s]?|hook[s]?|loft(?:s|ed)?|sail(?:s|ing|ed)?|rocket(?:s|ing|ed)?|sends? .* packing)\b/.test(text))
    return "unrecorded delivery or shot detail";
  if (/\b(?:single|one run)\b/.test(text) && b.runs !== 1) return "single claim";
  if (/\b(?:double|two runs)\b/.test(text) && b.runs !== 2) return "double claim";
  if (/\b(?:triple|three runs)\b/.test(text) && b.runs !== 3) return "triple claim";
  const overBalls = [...previous, b];
  const completedOver = b.legal && s.legalBalls % 6 === 0;
  const overRuns = overBalls.reduce((total, ball) => total + ball.runs, 0);
  const overLegal =
    overBalls.length === 6 && overBalls.every((ball) => ball.legal);
  const flags = {
    noBall: b.extra === "no-ball",
    wide: b.extra === "wide",
    freeHit: s.freeHit || b.extra === "no-ball",
    wicket: b.wicket,
    completedOver,
    maidenOver: completedOver && overLegal && overRuns === 0,
    hatTrick:
      b.wicket &&
      previous.length >= 2 &&
      previous.slice(-2).every((ball) => ball.wicket),
    chased: s.end === "chased",
    tied: s.end !== null && s.target !== null && s.runs === s.target - 1,
    lost: s.end !== null && s.target !== null && s.runs < s.target - 1,
    chaseAlive: s.target !== null && !s.end,
    boundaryBall: b.batRuns === 4 || b.batRuns === 6,
  };
  if (/\bwide\b/.test(text) && !flags.wide) return "wide claim";
  if (/\bno[- ]ball\b/.test(text) && !flags.noBall) return "no-ball claim";
  if (/\bfree hit\b/.test(text) && !flags.freeHit) return "free hit claim";
  if (/\bmaiden\b/.test(text) && !flags.maidenOver) return "maiden claim";
  if (/\bhat[- ]trick\b/.test(text) && !flags.hatTrick)
    return "hat-trick claim";
  if (/\bwickets?\b/.test(text) && !flags.wicket) return "wicket claim";
  if (/\bfours?\b/.test(text) && b.batRuns !== 4) return "four claim";
  if (/\bsix(?:es)?\b/.test(text) && b.batRuns !== 6) return "six claim";
  if (/\bno runs?\b/.test(text) && b.runs !== 0) return "no-run claim";
  if (
    /\b(?:is out|given out|dismissed|departs|takes? (?:a|the) wicket|gets? (?:a|the) wicket|what a wicket|big wicket|huge wicket|vital wicket|breakthrough)\b/.test(
      text,
    ) &&
    !flags.wicket
  )
    return "wicket claim";
  if (
    /\b(?:is bowled|bowled (?:him|her|them|the batter|the batsman)|clean(?:ed)? up|through the gate)\b/.test(
      text,
    ) &&
    !flags.wicket
  )
    return "bowled claim";
  // The simulator records bowled dismissals only; other modes would be invented.
  if (/\b(?:lbw|caught|stumped|run[- ]out)\b/.test(text))
    return "unrecorded dismissal type";
  if (/\b(?:dropped|put down|spilled|misfield)\b/.test(text))
    return "fielding claim";
  if (/\b(?:review|reviews|drs|third umpire)\b/.test(text))
    return "review claim";
  if (/\bboundar(?:y|ies)\b/.test(text) && !flags.boundaryBall)
    return "boundary claim";
  if (/\bmaximums?\b/.test(text) && b.batRuns !== 6) return "six claim";
  if (
    /\bdot balls?\b/.test(text) &&
    !(b.legal && b.runs === 0 && !b.wicket)
  )
    return "dot ball claim";
  if (
    /\b(?:end of (?:the )?over|over (?:ends|comes to an end)|that's the over)\b/.test(
      text,
    ) &&
    !flags.completedOver
  )
    return "end of over claim";
  if (
    /\b(?:won(?!['’]t)|victory|victorious|seals? the win|wins? it|wins? the (?:match|game))\b/.test(
      text,
    ) &&
    !flags.chased
  )
    return "win claim";
  if (/\b(?:tie|tied)\b/.test(text) && !flags.tied) return "tie claim";
  if (
    /\b(?:lost the (?:match|game)|defeat|fell short|falls short)\b/.test(text) &&
    !flags.lost
  )
    return "loss claim";
  if (/\b(?:to win|needs? to win)\b/.test(text) && !flags.chaseAlive)
    return "chase equation claim";
  if (/\b(?:all out|bowled out)\b/.test(text) && s.end !== "all-out")
    return "all out claim";
  const scored =
    /\b(?:scores?|scored|takes?|took|hits?|smacks?|drills?|punches?|collects?|picks?\s+up)\s+(?:a\s+|an\s+)?(one|single|two|double|three|triple|four|six)\b/.exec(
      text,
    );
  if (scored) {
    const value: Record<string, number> = {
      one: 1,
      single: 1,
      two: 2,
      double: 2,
      three: 3,
      triple: 3,
      four: 4,
      six: 6,
    };
    if (b.batRuns !== value[scored[1]]) return "run claim";
  }
  return undefined;
}

export function checkCommentary(
  raw: string,
  b: Delivery,
  context: CommentaryContext = {},
) {
  const { values, numbers } = ballFacts(b, context);
  const checked = validateProse(raw, {
    values,
    numbers,
    minLength: 15,
    maxLength: 320,
    requiredAny: ["batter", "bowler", "nonStriker"],
  });
  if (!checked.ok) return checked;
  const claim = claimProblem(raw, b, context);
  if (claim) return { ok: false as const, reason: claim };
  return checked;
}

function candidates(result: unknown) {
  if (!result || typeof result !== "object") return [];
  const value = result as { line?: unknown; lines?: unknown };
  const lines: string[] = [];
  if (typeof value.line === "string") lines.push(value.line);
  if (Array.isArray(value.lines))
    for (const item of value.lines)
      if (typeof item === "string") lines.push(item);
  return lines.slice(0, 4);
}

function supported(line: string, choices: string[]) {
  return openings.some((start) =>
    choices.some((clause) =>
      closings.some(
        (end) => [start, clause, end].filter(Boolean).join(" ") === line,
      ),
    ),
  );
}

// Older builds persisted verified template lines. They remain a read-only
// recovery source when the model is unavailable; new lines are per delivery.
async function historicalTemplates(db: Pool, b: Delivery, choices: string[]) {
  // Revalidate the original AI variants before reuse. Recent history may
  // contain only context-specific prose, which cannot be safely replayed.
  const saved = await db.query(
    "SELECT variants FROM commentary_templates WHERE outcome=$1",
    [JSON.stringify(choices)],
  );
  const variants = new Set<string>();
  for (const line of candidates({ lines: saved.rows[0]?.variants }))
    if (supported(line, choices)) variants.add(line);
  if (variants.size) return [...variants];
  const { rows } = await db.query<{ line: string; event: Delivery }>(
    `
    SELECT c.line,b.event FROM commentary c JOIN balls b USING(match_id,seq)
    WHERE c.line IS NOT NULL AND b.event->>'batRuns'=$1
      AND b.event->>'wicket'=$2 AND (b.event->>'extra') IS NOT DISTINCT FROM $3::text
    ORDER BY c.seq DESC LIMIT 24`,
    [b.batRuns, b.wicket, b.extra],
  );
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

function fillLegacy(line: string, b: Delivery) {
  return line
    .replaceAll("{score}", b.scoreAfter.runs + "/" + b.scoreAfter.wickets)
    .replaceAll("{batter}", b.batter)
    .replaceAll("{bowler}", b.bowler);
}

// Every delivery gets its own model draft with this ball's facts. The draft
// must use placeholders and pass deterministic checks before names and values
// are filled in locally. Failed or ungrounded drafts may recover a previously
// verified historical template, otherwise the worker retries later.
export function narrator(model: Model, db?: Pool) {
  return async (b: Delivery, context: CommentaryContext = {}, preferCache = false) => {
    const choices = descriptions({
      ...b, batter: "{batter}", bowler: "{bowler}",
    });
    if (db && preferCache) {
      const templates = await historicalTemplates(db, b, choices);
      if (templates.length)
        return fillLegacy(templates[b.seq % templates.length], b);
    }
    const { facts } = ballFacts(b, context);
    let failure: unknown = Error("Ungrounded commentary");
    try {
      const result = await model("commentary", commentaryInstructions +
        " Describe only the scoring outcome. The simulator cannot observe pitch length, shot type, speed, trajectory, fielding or positions. Omit these entirely. Prefer a short line such as '{batter} scores one off {bowler}.' for a single.",
        facts,
      );
      const lines = candidates(result);
      for (const raw of lines) {
        const checked = checkCommentary(raw, b, context);
        if (checked.ok) return checked.text;
      }
    } catch (error) {
      failure = error;
    }
    if (db) {
      const recovered = await historicalTemplates(db, b, choices).catch(
        () => [],
      );
      if (recovered.length)
        return fillLegacy(recovered[b.seq % recovered.length], b);
    }
    throw failure;
  };
}

const openings = ["", "{bowler} to {batter} —", "From {bowler} —"];
const closings = [
  "",
  "That makes it {score}.",
  "The score is {score}.",
  "It's {score}.",
];

// Context stays outside the reusable template. No score or target can leak
// from a previous game into this delivery.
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
  type Job = {
    match_id: string;
    seq: number;
    event: Delivery;
    attempts: number;
    recent: boolean;
    overs_limit: number;
    home: string;
    away: string;
  };
  async function processJob(job: Job) {
    try {
      // Only already-played deliveries in this over, even on delayed retries.
      const b = job.event;
      const { rows: previous } = await db.query<OverBall>(
        `SELECT runs,wicket,legal,(event->>'batRuns')::int AS "batRuns"
         FROM balls WHERE match_id=$1 AND event->>'gameNo'=$2
         AND event->>'innings'=$3 AND event->>'over'=$4 AND seq<$5 ORDER BY seq`,
        [job.match_id, b.gameNo, b.innings, b.over, job.seq],
      );
      const line = matchLine(
        await generate(job.event, {
          home: job.home,
          away: job.away,
          oversLimit: job.overs_limit,
          previous,
        }, !job.recent),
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
    } catch (error) {
      // Limit retries per job, never permanently abandon a delivery.
      const backoff =
        Date.now() +
        Math.min(300, 5 * 2 ** Math.min(job.attempts - 1, 6)) * 1000;
      const due = new Date(
        error instanceof RateLimited ? Math.max(backoff, error.until) : backoff,
      );
      await db.query(
        "UPDATE commentary SET due=$4 WHERE match_id=$1 AND seq=$2 AND attempts=$3 AND line IS NULL",
        [job.match_id, job.seq, job.attempts, due],
      );
    }
  }
  async function drain() {
    const { rows } = await db.query<Job>(`
 WITH jobs AS (
 SELECT match_id,seq FROM commentary WHERE line IS NULL AND due<=clock_timestamp()
 ORDER BY seq DESC LIMIT 24 FOR UPDATE SKIP LOCKED)
 UPDATE commentary c SET attempts=c.attempts+1,due=clock_timestamp()+interval '15 seconds'
 FROM jobs j JOIN balls b USING(match_id,seq) JOIN matches m ON m.id=j.match_id
 WHERE c.match_id=j.match_id AND c.seq=j.seq RETURNING c.match_id,c.seq,c.attempts,b.event,m.overs_limit,m.home,m.away,c.seq>m.last_seq-12 AS recent`);
    // Keep within the provider's per-task concurrency while still draining a
    // burst of queued retries.
    let next = 0;
    async function lane() {
      while (next < rows.length) {
        const job = rows[next++];
        await processJob(job);
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(2, rows.length) }, () => lane()),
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
