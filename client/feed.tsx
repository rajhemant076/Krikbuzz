import type { Delivery } from "../shared/cricket";
import type { Match } from "../shared/contract";
import "./feed.css";
import { descriptions } from "../shared/commentary";
import { useState } from "react";
import { Pause, Play } from "lucide-react";

function outcome(b: Delivery) {
  if (b.wicket) return ["W", "Bowled"];
  if (b.extra === "wide") return ["Wd", "Wide"];
  if (b.extra === "no-ball") return ["Nb", "No-ball"];
  const names: Record<number, string> = {
    0: "Dot ball",
    1: "1 run",
    4: "Four",
    6: "Six",
  };
  return [String(b.runs), names[b.runs] ?? b.runs + " runs"];
}

export function Recent({ balls }: { balls: Delivery[] }) {
  if (!balls.length) return null;
  const recent = balls.slice(0, 6).reverse();
  return (
    <div className="recent">
      <span>Last {recent.length}</span>
      <ol aria-label="Latest deliveries, oldest first">
        {recent.map((b) => {
          const [label, text] = outcome(b);
          return (
            <li key={b.seq} className="outcome" data-kind={label}>
              <span aria-hidden="true">{label}</span>
              <span className="sr-only">{text}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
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
  const [paused, freeze] = useState<Delivery[]>();
  return (
    <>
      <div className="feed-tools">
        <h2>{paused ? "Feed paused" : "Recent deliveries"}</h2>
        <button onClick={() => freeze(paused ? undefined : balls)}>
          {paused ? <Play size={15} /> : <Pause size={15} />}
          {paused ? "Resume feed" : "Pause feed"}
        </button>
      </div>
      {paused && (
        <p className="paused" role="status">
          Showing game {paused[0].gameNo} through delivery {paused[0].seq}. The
          scoreboard still updates.
        </p>
      )}
      <ol aria-label="Recent deliveries">
        {(paused ?? balls).map((b) => {
          const s = b.scoreAfter;
          const [label, text] = outcome(b);
          return (
            <li key={b.seq} className="play">
              <span className="ball-number">
                {b.over - 1}.
                {s.legalBalls - (b.over - 1) * 6 + Number(!b.legal)}
              </span>
              <span aria-hidden="true" className="outcome" data-kind={label}>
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
    </>
  );
}
