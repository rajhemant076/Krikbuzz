import type { State, Delivery } from "../shared/cricket.js";
export type Outcome =
  | { batRuns: 0 | 1 | 2 | 3 | 4 | 6; extra?: "no-ball" }
  | { extra: "wide"; batRuns: 0 }
  | { wicket: true };
export function initial(gameNo = 1, target: number | null = null): State {
  return {
    gameNo,
    innings: target === null ? 1 : 2,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    striker: 0,
    partner: 1,
    target,
    freeHit: false,
    end: null,
  };
}
export function nextInnings(previous: State) {
  if (!previous.end) return previous;
  return previous.innings === 1
    ? initial(previous.gameNo, previous.runs + 1)
    : initial(previous.gameNo + 1);
}
export function score(before: State, limit: number, outcome: Outcome): State {
  if (before.end) throw Error("Innings is closed");
  const wicket = "wicket" in outcome;
  if (wicket && before.freeHit)
    throw Error("Bowled cannot dismiss a batter on a free hit");
  const extra = wicket ? undefined : outcome.extra;
  const bat = wicket ? 0 : outcome.batRuns;
  const runs = before.runs + bat + Number(!!extra);
  const legalBalls = before.legalBalls + Number(!extra);
  const wickets = before.wickets + Number(wicket);
  let { striker, partner } = before;
  if (wicket && wickets < 10) striker = wickets + 1;
  if (bat % 2) [striker, partner] = [partner, striker];
  if (!extra && legalBalls % 6 === 0) [striker, partner] = [partner, striker];
  const end =
    before.target !== null && runs >= before.target
      ? "chased"
      : wickets === 10
        ? "all-out"
        : legalBalls === limit * 6
          ? "overs"
          : null;
  return {
    ...before,
    runs,
    wickets,
    legalBalls,
    striker,
    partner,
    freeHit: extra === "no-ball" || (extra === "wide" && before.freeHit),
    end,
  };
}
const teams = [
  [
    "A. Rao",
    "V. Singh",
    "K. Shah",
    "S. Mehta",
    "R. Iyer",
    "J. Patel",
    "N. Verma",
    "Z. Khan",
    "P. Yadav",
    "D. Kumar",
    "S. Das",
  ],
  [
    "T. Woods",
    "M. Blake",
    "L. Reed",
    "G. Hayes",
    "C. Ellis",
    "J. Davis",
    "B. Mills",
    "W. Stone",
    "A. Jones",
    "H. Bell",
    "Z. Lee",
  ],
];
export function generate(
  previous: State,
  limit: number,
  seq: number,
  random = Math.random,
): Delivery {
  const s = nextInnings(previous);
  const over = Math.floor(s.legalBalls / 6) + 1;
  const batting = teams[s.innings - 1],
    bowling = teams[2 - s.innings];
  const n = random();
  const outcome: Outcome =
    n < 0.04
      ? { extra: "wide", batRuns: 0 }
      : n < 0.07
        ? { extra: "no-ball", batRuns: 0 }
        : n < 0.15 && !s.freeHit
          ? { wicket: true }
          : {
              batRuns:
                n < 0.37
                  ? 0
                  : n < 0.68
                    ? 1
                    : n < 0.78
                      ? 2
                      : n < 0.8
                        ? 3
                        : n < 0.94
                          ? 4
                          : 6,
            };
  const scoreAfter = score(s, limit, outcome);
  const extra = "extra" in outcome ? (outcome.extra ?? null) : null;
  return {
    type: "ball",
    seq,
    createdAtMs: Date.now(),
    gameNo: s.gameNo,
    innings: s.innings,
    over,
    batter: batting[s.striker],
    nonStriker: batting[s.partner],
    bowler: bowling[10 - ((over - 1) % 5)],
    batRuns: "batRuns" in outcome ? outcome.batRuns : 0,
    extras: Number(!!extra),
    extra,
    runs: scoreAfter.runs - s.runs,
    legal: !extra,
    wicket: "wicket" in outcome,
    scoreAfter,
  };
}
