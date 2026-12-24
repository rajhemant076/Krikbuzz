import type { Delivery } from "../shared/cricket";
import type { Match } from "../shared/contract";
import "./feed.css";
import { descriptions } from "../shared/commentary";
export function matchNote(m: Match) {
  if (m.end && m.target) {
    if (m.runs >= m.target)
      return m.away + " won by " + (10 - m.wickets) + " wickets";
    if (m.runs === m.target - 1) return "Match tied";
    const margin = m.target - m.runs - 1;
    return m.home + " won by " + margin + " run" + (margin === 1 ? "" : "s");
  }
  if (m.end) return m.away + " need " + (m.runs + 1) + " to win";
  if (m.target)
    return (
      m.away +
      " need " +
      (m.target - m.runs) +
      " off " +
      (m.oversLimit * 6 - m.legalBalls) +
      " balls"
    );
  return m.home + " batting";
}
export function Feed({ balls }: { balls: Delivery[] }) {
  return (
    <ol aria-label="Recent deliveries">
      {balls.map((b) => {
        const s = b.scoreAfter;
        const label = b.wicket
          ? "W"
          : b.extra === "wide"
            ? "Wd"
            : b.extra === "no-ball"
              ? "Nb"
              : String(b.runs);
        const text = b.wicket
          ? "Bowled"
          : b.extra === "wide"
            ? "Wide"
            : b.extra === "no-ball"
              ? "No-ball"
              : !b.runs
                ? "Dot ball"
                : b.runs === 4
                  ? "Four"
                  : b.runs === 6
                    ? "Six"
                    : b.runs === 1
                      ? "1 run"
                      : b.runs + " runs";
        return (
          <li key={b.seq} className="play">
            <span className="ball-number">
              {b.over - 1}.{s.legalBalls - (b.over - 1) * 6 + Number(!b.legal)}
            </span>
            <span className="outcome" data-kind={label}>
              {label}
            </span>
            <div>
              <b>{text}</b>
              <p>
                {b.bowler} to {b.batter}
              </p>
              <p className="comment">
                {b.source === "ai" && <small>AI</small>}
                {b.commentary ?? descriptions(b)[0]}
              </p>
            </div>
            <div className="total">
              {s.runs}/{s.wickets}
              <p>Inn {b.innings}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
