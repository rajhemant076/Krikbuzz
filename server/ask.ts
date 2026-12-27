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
by at now right match game india australia first second 1st 2nd innings combined across both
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
    !/\b(first|second|1st|2nd|this|current|india|australia|both) innings\b/.test(q)
  )
    return false;
  if (/\b(player|batsman|batter)\b/.test(q) && !patterns.top?.test(q))
    return false;
  if (/\bbowler\b/.test(q) && !patterns.last?.test(q)) return false;
  return true;
}
type Intent = (typeof intents)[number];
const patterns: Record<Exclude<Intent, "unknown">, RegExp> = {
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

type Boundary = "sixes" | "fours" | "boundaries";
function boundaryCount(balls: Delivery[], kind: Boundary) {
  const count = balls.filter((b) =>
    kind === "boundaries"
      ? b.batRuns === 4 || b.batRuns === 6
      : b.batRuns === (kind === "sixes" ? 6 : 4),
  ).length;
  const singular = { sixes: "six", fours: "four", boundaries: "boundary" };
  return count + " " + (count === 1 ? singular[kind] : kind);
}

// The model classifies a statistic. Only local code can bind its population.
function resolveQuestion(q: string, m: Match) {
  // A single over selector is required. Never silently take the first of two.
  if ((q.match(new RegExp(patterns.over, "gi")) ?? []).length > 1)
    return;
  const matchRuns =
    /^(?:please )?(?:(?:how many|what is the|show|give me|tell me) )?(?:total |combined )?runs(?: (?:were |have been )?scored)? (?:in|for|across) (?:(?:this |the )?(?:game|match)|both innings)(?: so far)?[?.!]*$/.test(q);
  if (matchRuns) return { intent: "score" as const, innings: m.innings, gameWide: true };
  if (/\b(combined|both|across)\b/.test(q)) return;
  const first = /\b(first|1st) innings\b|\bindia\b/.test(q);
  const second = /\b(second|2nd) innings\b|\baustralia\b/.test(q);
  const current =
    /\b(?:this|current) innings\b|\b(?:batting|current|this) team\b/.test(q);
  const innings = first ? 1 : second ? 2 : m.innings;
  if (
    (first && second) ||
    innings > m.innings ||
    (current && innings !== m.innings)
  )
    return;
  const matches = (Object.keys(patterns) as (keyof typeof patterns)[]).filter((key) =>
    patterns[key]?.test(q),
  );
  const counts = matches.filter(
    (i): i is Boundary => i === "sixes" || i === "fours" || i === "boundaries",
  );
  if (counts.length > 1) return;
  const leader = matches.includes("top");
  if (
    leader &&
    matches.some((i) => i !== "top" && i !== "score" && i !== counts[0])
  )
    return;
  if (
    counts.length &&
    matches.some(
      (i) =>
        i !== "top" &&
        i !== counts[0] &&
        !(i === "score" && /\btotal\b/.test(q)),
    )
  )
    return;
  if (!leader && !counts.length && matches.length > 1) {
    const compatible =
      (matches.every(
        (i) => i === "required" || i === "rate" || i === "target",
      ) &&
        matches.includes("required")) ||
      matches.every((i) => i === "over" || i === "score") ||
      matches.every((i) => i === "target" || i === "score");
    if (!compatible) return;
  }
  const intent = counts.at(0) ?? matches.at(0);
  if (!intent || (matches.includes("over") && intent !== "over")) return;
  if (
    /\bhow many runs (did|has|by)\b/.test(q) &&
    !(first || second || current || leader || /\bteam\b/.test(q))
  )
    return;
  if (/\bhow many wickets (did|has|by)\b/.test(q) && !/\blost\b/.test(q))
    return;
  const gameWide =
    !first &&
    !second &&
    !current &&
    !/\bteam\b/.test(q) &&
    (leader ||
      counts.length > 0 ||
      (intent === "wickets" && /\b(match|game)\b/.test(q)));
  return {
    intent,
    innings,
    gameWide,
    leaderCount: leader ? counts[0] : undefined,
  };
}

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
    .replace(/\bteam (?:currently |now )?batting\b/g, "batting team")
    .replace(/\b(?:what|who)[’']s\b/g, (word) => word.slice(0, -2) + " is")
    .replace(/\b(?:team|india|australia)[’']s\b/g, (word) => word.slice(0, -2))
    .replace(
      /\b(?:leading|top|highest scoring) (?:batter|batsman)\b/g,
      "top scorer",
    )
    .replace(/\b(previous|latest) over\b/g, "last over");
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
  const parsed = resolveQuestion(q, m);
  if (!parsed) return refusal;
  const { intent, innings, gameWide, leaderCount } = parsed;
  const stripped = q.replace(
    /\b(1st|2nd) innings\b|\bover \d+\b|\b\d+(st|nd|rd|th) over\b/g,
    "",
  );
  if (/\d/.test(stripped) || /\b(and|or)\b/.test(q)) return refusal;
  const inferred = await model(
    "ask",
    'Identify one current game fact. Return {"intent":"top"} for leading batter, score for innings totals, wickets for wickets lost, rate for current run rate, required for required run rate, target for chase, last for latest delivery, boundaries for fours plus sixes, sixes or fours for separate counts (including counts by the top scorer), over for requested over runs, unknown for unsupported or ambiguous questions. Return only the intent.',
    { question },
  )
    .then((value) => schema.parse(value).intent)
    .catch(() => undefined);
  // The model may select only a supported statistic. It supplies no names, SQL, counts or scopes.
  // The exact match-total grammar has an unambiguous local calculation.
  const matchRuns = gameWide && intent === "score";
  if (inferred === "unknown" && !matchRuns) return refusal;
  if (
    /\b(salary|age|venue|stadium|captain|umpire|toss|attendance|date|time|year|country|records?|favourite|fantasy|career|birthday|temperature|points|football|soccer|goals?|dls|tomorrow|won|retired|previous match|other match|expected|projected|forecast)\b/.test(
      q,
    )
  )
    return refusal;
  if (/\b(who|which)\b/.test(q) && intent !== "top" && intent !== "last")
    return refusal;
  if (
    inferred &&
    inferred !== intent &&
    !(matchRuns && inferred === "unknown") &&
    !(intent === "over" && inferred === "score")
  )
    return refusal;
  if (
    /\b(against|versus|yesterday|innings break|test match|ipl|world cup|player of|boundary length|fastest|slowest|opener|lowest|best bowler|bowling figures|maiden|hat.trick|highest partnership)\b/.test(
      q,
    )
  )
    return refusal;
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
  const statistic = leaderCount ? "top" : intent;
  switch (statistic) {
    case "top": {
      const scores = new Map<string, number>();
      for (const b of balls)
        scores.set(b.batter, (scores.get(b.batter) ?? 0) + b.batRuns);
      const high = Math.max(...scores.values());
      if (!high) return scope + " — no batter has scored yet.";
      const leaders = [...scores]
        .filter(([, r]) => r === high)
        .map(([name]) => name);
      if (leaderCount) {
        fact = leaders
          .map(
            (name) =>
              name +
              " — " +
              boundaryCount(
                balls.filter((b) => b.batter === name),
                leaderCount,
              ),
          )
          .join(", ");
        break;
      }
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
      if (matchRuns) {
        const total = balls.reduce((sum, b) => sum + b.runs, 0);
        fact = total + (total === 1 ? " run" : " runs") + " including extras";
        break;
      }
      fact =
        state.runs +
        "/" +
        state.wickets +
        " after " +
        overs(state.legalBalls) +
        (state.legalBalls === 6 ? " over" : " overs");
      break;
    case "wickets": {
      // The scoreboard resets between innings. Count dismissals within
      // the resolved scope and never sum cumulative scoreboard values.
      const wickets = balls.filter((b) => b.wicket).length;
      fact = wickets + " wicket" + (wickets === 1 ? "" : "s") + " lost";
      break;
    }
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
            (m.oversLimit * 6 - state.legalBalls === 1 ? " ball" : " balls"));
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
    case "boundaries":
    case "sixes":
    case "fours":
      fact = boundaryCount(balls, statistic);
      break;
    default:
      return refusal;
    case "over": {
      const number = q.match(/over (\d+)|(\d+)(?:st|nd|rd|th) over/);
      const over = number
        ? Number(number[1] ?? number[2])
        : q.includes("last over")
          ? Math.floor(state.legalBalls / 6)
          : last.over;
      const batch = balls.filter((b) => b.over === over);
      if (!batch.length) return refusal;
      const runs = batch.reduce((sum, b) => sum + b.runs, 0);
      fact =
        "Over " +
        over +
        " — " +
        runs +
        (runs === 1 ? " run" : " runs") +
        " including extras" +
        (batch.filter((b) => b.legal).length === 6 ? "" : " (partial)");
      break;
    }
  }
  return scope + " · " + fact + ".";
}
