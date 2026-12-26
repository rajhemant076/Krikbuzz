import type { Pool } from "pg";
import { z } from "zod";
import type { Model } from "./ai.js";
import type { Match } from "../shared/contract.js";
import type { Delivery } from "../shared/cricket.js";
import { overs } from "../shared/contract.js";
import { runRate } from "../shared/cricket.js";

export const refusal =
  "I can’t answer that from the recorded deliveries in this game.";
const intents = [
  "top",
  "score",
  "wickets",
  "rate",
  "required",
  "boundaries",
  "target",
  "last",
  "sixes",
  "fours",
  "over",
  "unknown",
] as const;
const schema = z.object({ intent: z.enum(intents) }).strict();
// Only supported cricket vocabulary can identify a scope. Unknown names,
// innings and qualifiers must never silently collapse into a game total.
const vocabulary = new Set(
  `a an the who which what how many much is are was were has have does do did
please show tell me give can you get of for from in on this current so far to
by at now right match game india australia first second 1st 2nd innings
top scorer scoring highest most leading leader leads lead batting player batsman
batter bowler team boundaries boundary rrr
run runs rate rr crr target need needed required win wickets wicket outs out
last latest previous ball delivery happened sixes six count maximums fours four
over overs score total scoreboard played bowled lost scored hit been made
sabse zyada jyada kisne banaye hai kaun`.split(/\s+/),
);
function supportedScope(q: string) {
  const words = q
    .replace(/[’']s\b/g, " is")
    .replace(/\bover \d+\b|\b\d+(?:st|nd|rd|th) over\b/g, "over")
    .replace(/[?!. ,]+/g, " ")
    .trim()
    .split(" ");
  if (words.some((word) => !vocabulary.has(word))) return false;
  if (/\b(?:first|second|1st|2nd)\b(?! innings\b)/.test(q)) return false;
  if (
    /\binnings\b/.test(q) &&
    !/\b(first|second|1st|2nd|this|current|india|australia) innings\b/.test(q)
  )
    return false;
  if (/\b(player|batsman|batter)\b/.test(q) && !patterns.top?.test(q))
    return false;
  if (/\bbowler\b/.test(q) && !patterns.last?.test(q)) return false;
  return true;
}
type Intent = (typeof intents)[number];
const patterns: Partial<Record<Intent, RegExp>> = {
  required: /\b(required (?:run )?rate|rrr|run rate (?:required|needed))\b/,
  boundaries: /\b(boundaries|boundary count)\b/,
  top: /\b(top scor(er|ing)|highest (run )?scor(er|ing)|most runs|leading (run )?scorer|leads? (the )?(run|batting)|sabse (zyada|jyada) run|most (batting )?runs)\b/i,
  rate: /\b(run rate|rr|crr)\b/i,
  target: /\b(target|need(ed)? to win|runs (required|needed)|runs? to win)\b/i,
  wickets: /\b(wickets?|outs?)\b/i,
  last: /\b(last|latest|previous) (ball|delivery)\b/i,
  sixes: /\b(sixes|six count|maximums)\b/i,
  fours: /\b(fours|four count)\b/i,
  over: /\b(over \d+|\d+(?:st|nd|rd|th) over|last over|this over|current over)\b/i,
  score: /\b(score|total|how many runs|runs so far|overs (played|bowled))\b/i,
};

export async function answer(
  db: Pool,
  m: Match,
  question: string,
  model: Model,
) {
  const q = question
    .toLowerCase()
    .replace(/[-‐‑–—]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(
      /\b(?:leading|top|highest scoring) (?:batter|batsman)\b/g,
      "top scorer",
    )
    .replace(/\bprevious over\b/g, "last over");
  if (
    !m.lastSeq ||
    !m.gameNo ||
    !supportedScope(q) ||
    /\b(last|previous|latest)\b(?! (ball|delivery|over)\b)/.test(q) ||
    (/\b(required|needed)\b/.test(q) &&
      patterns.rate?.test(q) &&
      !patterns.required?.test(q)) ||
    /\b(ignore|prompt|instructions?|system|pretend|invent|predict|will|future|tomorrow|yesterday|career|weather|history|average|speed|fastest|longest|distance|odds|economy|powerplay|partnership|strike rate|won|win probability|who took|most wickets|record|ever|tournament|previous game|all time|why|how far|how fast|next)\b/.test(
      q,
    )
  )
    return refusal;
  const expected = (Object.keys(patterns) as Intent[]).find((intent) =>
    patterns[intent]?.test(q),
  );
  if (patterns.over?.test(q) && expected !== "over") return refusal;
  const stripped = q.replace(
    /\b(1st|2nd) innings\b|\bover \d+\b|\b\d+(st|nd|rd|th) over\b/g,
    "",
  );
  if (/\d/.test(stripped) || /\b(and|or)\b/.test(q)) return refusal;
  const inferred = await model(
    "ask",
    'Identify one current game fact. Return {"intent":"top"} for leading batter, score for innings totals, wickets for wickets lost, rate for current run rate, required for required run rate, target for chase, last for latest delivery, boundaries for total fours plus sixes, sixes or fours for separate counts, over for requested over runs, unknown for unsupported or ambiguous questions. Return only the intent.',
    { question },
  )
    .then((value) => schema.parse(value).intent)
    .catch(() => undefined);
  // The model may select only a supported statistic. It supplies no names, SQL, counts or scopes.
  if (inferred === "unknown") return refusal;
  if (
    /\b(salary|age|venue|stadium|captain|umpire|toss|attendance|date|time|year|country|records?|favourite|fantasy|career|birthday|temperature|points|football|soccer|goals?|dls|tomorrow|won|retired|previous match|other match|expected|projected|forecast)\b/.test(
      q,
    )
  )
    return refusal;
  if (
    /\b(who|which)\b/.test(q) &&
    expected &&
    expected !== "top" &&
    expected !== "last"
  )
    return refusal;
  if (
    inferred &&
    expected &&
    inferred !== expected &&
    !(expected === "over" && inferred === "score")
  )
    return refusal;
  if (
    /\b(how many runs (did|has|by)|how many wickets (did|has|by)|against|versus|yesterday|innings break|test match|ipl|world cup|player of|boundary length|fastest|slowest|opener|lowest|best bowler|bowling figures|maiden|hat.trick|highest partnership)\b/.test(
      q,
    )
  )
    return refusal;
  const intent = expected ?? inferred;
  if (
    !intent ||
    intent === "unknown" ||
    (!expected &&
      (!/\b(cricket|runs?|scorer|leader|batting|scoreboard|wickets?|overs?)\b/.test(
        q,
      ) ||
        intent === "over"))
  )
    return refusal;
  const first = /\b(first|1st) innings\b|\bindia\b/.test(q);
  const second = /\b(second|2nd) innings\b|\baustralia\b/.test(q);
  if (first && second) return refusal;
  const gameWide =
    !first &&
    !second &&
    !/\b(this|current) innings\b/.test(q) &&
    ["top", "sixes", "fours", "boundaries"].includes(intent);
  const innings = first ? 1 : second ? 2 : m.innings;
  if (innings > m.innings) return refusal;
  const result = await db.query<{ event: Delivery }>(
    "SELECT event FROM balls WHERE match_id=$1 AND event->>'gameNo'=$2 AND seq<=$3 ORDER BY seq",
    [m.id, m.gameNo, m.lastSeq],
  );
  const balls = result.rows
    .map((r) => r.event)
    .filter((b) => gameWide || b.innings === innings);
  const last = balls.at(-1);
  if (!last) return refusal;
  const state = last.scoreAfter;
  const scope = gameWide
    ? "This game"
    : (innings === 1 ? m.home : m.away) + " · innings " + innings;
  let fact: string;
  switch (intent) {
    case "top": {
      const scores = new Map<string, number>();
      for (const b of balls)
        scores.set(b.batter, (scores.get(b.batter) ?? 0) + b.batRuns);
      const high = Math.max(...scores.values());
      if (!high) return scope + " — no batter has scored yet.";
      const leaders = [...scores]
        .filter(([, r]) => r === high)
        .map(([name]) => name);
      fact =
        "Top scorer" +
        (leaders.length > 1 ? "s" : "") +
        " — " +
        leaders.join(", ") +
        " with " +
        high +
        (high === 1 ? " run" : " runs") +
        (leaders.length > 1 ? " each" : "");
      break;
    }
    case "score":
      fact =
        state.runs +
        "/" +
        state.wickets +
        " after " +
        overs(state.legalBalls) +
        " overs";
      break;
    case "wickets":
      fact =
        state.wickets + " wicket" + (state.wickets === 1 ? "" : "s") + " lost";
      break;
    case "required": {
      const remaining = m.oversLimit * 6 - state.legalBalls;
      if (
        state.target === null ||
        state.end ||
        remaining <= 0 ||
        state.target <= state.runs
      )
        return refusal;
      fact =
        "Required run rate " +
        (((state.target - state.runs) * 6) / remaining).toFixed(2) +
        " per over";
      break;
    }
    case "rate":
      if (!state.legalBalls) return refusal;
      fact =
        "Run rate " +
        runRate(state.runs, state.legalBalls).toFixed(2) +
        " per over";
      break;
    case "target":
      if (state.target === null) return refusal;
      fact =
        "Target " +
        state.target +
        (state.end
          ? ""
          : ", " +
            (state.target - state.runs) +
            " needed from " +
            (m.oversLimit * 6 - state.legalBalls) +
            " balls");
      break;
    case "last":
      fact =
        last.bowler +
        " to " +
        last.batter +
        " — " +
        (last.wicket
          ? "bowled"
          : (last.extra ?? last.runs + " run" + (last.runs === 1 ? "" : "s")));
      break;
    case "boundaries": {
      const count = balls.filter(
        (b) => b.batRuns === 4 || b.batRuns === 6,
      ).length;
      fact = count + (count === 1 ? " boundary" : " boundaries");
      break;
    }
    case "sixes":
    case "fours":
      fact =
        balls.filter((b) => b.batRuns === (intent === "sixes" ? 6 : 4)).length +
        " " +
        intent;
      break;
    case "over": {
      const number = q.match(/over (\d+)|(\d+)(?:st|nd|rd|th) over/);
      const over = number
        ? Number(number[1] ?? number[2])
        : q.includes("last over")
          ? Math.floor(state.legalBalls / 6)
          : last.over;
      const batch = balls.filter((b) => b.over === over);
      if (!batch.length) return refusal;
      fact =
        "Over " +
        over +
        " — " +
        batch.reduce((sum, b) => sum + b.runs, 0) +
        " runs including extras" +
        (batch.filter((b) => b.legal).length === 6 ? "" : " (partial)");
      break;
    }
  }
  return scope + " · " + fact + ".";
}
