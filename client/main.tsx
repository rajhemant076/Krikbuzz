import { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Info,
  Radio,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import "@fontsource-variable/inter";
import "@fontsource/barlow-condensed/700.css";
import { stream } from "./stream";
import { overs, type Match } from "../shared/contract";
import "./style.css";
import { runRate, type Delivery } from "../shared/cricket";
import { Feed, Recent, matchNote } from "./feed";
import { OfflineAccess } from "./OfflineAccess";
import { Account, type Session } from "./Account";
import { PushToggle } from "./PushToggle";
import { Predictions, type FanProps, type Update } from "./Predictions";
import { Conversation } from "./Conversation";
import type { ChatMessage } from "../shared/chat";
import { mergeRecap, type Recap } from "../shared/recap";

function Ball() {
  return (
    <svg width="32" height="32" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="18" fill="currentColor" />
      <g
        transform="rotate(35 20 20)"
        stroke="#0c3034"
        strokeWidth="2"
        fill="none"
      >
        <path d="M20 2V38" />
        <path d="M16 3V37 M24 3V37" strokeDasharray="2 2" />
      </g>
    </svg>
  );
}
function Field() {
  return (
    <svg className="field" viewBox="0 0 600 310" aria-hidden="true">
      <defs>
        <pattern
          id="stripe"
          width="60"
          height="10"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(35)"
        >
          <rect width="30" height="10" fill="#fff" opacity=".035" />
        </pattern>
      </defs>
      {[225, 204, 184, 164].map((r) => (
        <ellipse
          key={r}
          cx="331"
          cy="156"
          rx={r * 1.27}
          ry={r}
          fill="none"
          stroke="#82e6ba"
          opacity=".15"
          strokeWidth="2"
        />
      ))}
      <ellipse
        cx="331"
        cy="156"
        rx="190"
        ry="146"
        fill="#146456"
        stroke="#4f9880"
        strokeWidth="2"
      />
      <ellipse cx="331" cy="156" rx="190" ry="146" fill="url(#stripe)" />
      <g transform="rotate(33 331 156)" fill="none" stroke="#8ce3aa">
        <rect
          x="264"
          y="44"
          width="134"
          height="224"
          rx="67"
          strokeDasharray="5 5"
          opacity=".75"
        />
        <rect
          x="311"
          y="100"
          width="40"
          height="112"
          fill="#ceb882"
          stroke="none"
        />
        <path
          d="M311 117h40m-40 78h40M320 100v17m22-17v17m-22 78v17m22-17v17"
          stroke="#fff"
        />
      </g>
      {[
        [180, 151],
        [250, 71],
        [450, 95],
        [388, 260],
        [234, 223],
        [460, 199],
        [343, 55],
        [391, 106],
        [286, 191],
        [346, 124],
        [316, 172],
      ].map(([x, y]) => (
        <circle
          key={x}
          cx={x}
          cy={y}
          r="5"
          fill="#d8f4cb"
          stroke="#0e4737"
          strokeWidth="2"
        />
      ))}
    </svg>
  );
}
function Team({ name }: { name: string }) {
  return (
    <div className="team">
      <svg
        viewBox="0 0 36 24"
        width="1.4em"
        aria-hidden="true"
        style={{ borderRadius: 3 }}
      >
        {name === "India" ? (
          <>
            <rect width="36" height="24" fill="white" />
            <path d="M0 0h36v8H0z" fill="#f93" />
            <path d="M0 16h36v8H0z" fill="#138808" />
            <circle
              cx="18"
              cy="12"
              r="3.4"
              fill="none"
              stroke="navy"
              strokeWidth=".7"
            />
            {Array.from({ length: 12 }, (_, n) => (
              <path
                key={n}
                d="M18 8.6v6.8"
                transform={"rotate(" + n * 15 + " 18 12)"}
                stroke="navy"
                strokeWidth=".28"
              />
            ))}
          </>
        ) : (
          <>
            <rect width="36" height="24" fill="#132e82" />
            <path
              d="M0 0l18 12M0 12L18 0M9 0v12M0 6h18"
              stroke="white"
              strokeWidth="3"
            />
            <path
              d="M0 0l18 12M0 12L18 0M9 0v12M0 6h18"
              stroke="#d32840"
              strokeWidth="1.5"
            />
            {[
              [9, 18, 2.6],
              [27, 19, 1.7],
              [22, 10, 1.6],
              [27, 4, 1.6],
              [32, 9, 1.6],
              [29, 13, 1],
            ].map(([x, y, r]) => (
              <path
                key={y}
                transform={"translate(" + x + " " + y + ") scale(" + r + ")"}
                fill="white"
                d="M0-1L.28-.35 .98-.22 .45.1 .43.9 0 .45-.43.9-.45.1-.98-.22-.28-.35Z"
              />
            ))}
          </>
        )}
      </svg>
      {name}
    </div>
  );
}
function Dashboard({
  match: m,
  balls,
  messages,
  recaps,
  ...fans
}: {
  match: Match;
  balls: Delivery[];
  messages: ChatMessage[];
  recaps: Recap[];
} & FanProps) {
  const [view, setView] = useState(
    navigator.onLine ? "Ball by ball" : "Scorecard",
  );
  const [expanded, setExpanded] = useState(false);
  const [announce, setAnnounce] = useState(true);
  const waiting = m.status === "waiting";
  return (
    <main id="match" tabIndex={-1}>
      <div className="flex items-center justify-between mb-5">
        <h1>Match centre</h1>
        <span className="tag">DEMO · GAME {m.gameNo ?? 1}</span>
      </div>
      <section className="hero" aria-label="Scoreboard">
        <Field />
        <div className="relative">
          <div className="eyebrow flex items-center gap-2">
            <i />
            {!fans.connected
              ? "SAVED SCORE"
              : waiting
                ? "AWAITING FIRST BALL"
                : m.status.toUpperCase()}
          </div>
          <div className="sides">
            <Team name={m.home} />
            <span className="vs">vs</span>
            <Team name={m.away} />
          </div>
          <div
            className="sr-only"
            aria-live={announce && fans.connected ? "polite" : "off"}
            aria-atomic="true"
          >
            {m.innings === 1 ? m.home : m.away}, {m.runs} runs for {m.wickets}{" "}
            wickets after {m.legalBalls} legal balls.
          </div>
          <div className="flex items-baseline gap-4" aria-hidden="true">
            <strong>
              {m.runs}/{m.wickets}
            </strong>
            <span className="overs">
              {overs(m.legalBalls)} <small>OV</small>
            </span>
          </div>
          <div className="stats">
            Innings {m.innings}
            <b />
            Run rate{" "}
            <span>
              {m.legalBalls ? ((6 * m.runs) / m.legalBalls).toFixed(2) : "—"}
            </span>
          </div>
          {!waiting && <div className="match-note">{matchNote(m)}</div>}
          <Recent balls={balls} />
        </div>
      </section>
      <nav className="jump" aria-label="Match shortcuts">
        <a href="#views">Match views</a>
        <a href="#predict">
          Predict &amp; leaderboard <ArrowRight size={15} />
        </a>
      </nav>
      {recaps.length > 0 && (
        <section className="recaps panel" aria-label="Innings summaries">
          {recaps.map((r) => (
            <details key={r.through}>
              <summary>
                <span className="recap-source">
                  {r.source === "ai" ? "AI recap" : "Scorebook"}
                </span>
                <b>
                  Game {r.gameNo} · {r.innings === 1 ? m.home : m.away}
                </b>
                <span className="recap-title">{r.summary}</span>
                <span className="recap-action">
                  3 highlights <ChevronDown size={16} />
                </span>
              </summary>
              <ol>
                {r.highlights.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ol>
            </details>
          ))}
        </section>
      )}
      <div className="match-grid">
        <section
          className="panel"
          id="views"
          aria-label="Match views"
          tabIndex={-1}
        >
          <div className="tabs" role="group" aria-label="Choose a match view">
            {["Ball by ball", "Scorecard", "Fan chat", "Ask the match"].map(
              (t) => (
                <button
                  key={t}
                  aria-pressed={view === t}
                  onClick={() => setView(t)}
                >
                  {t}
                </button>
              ),
            )}
          </div>
          {view === "Fan chat" || view === "Ask the match" ? (
            <Conversation
              key={
                view +
                (fans.session?.user.id ?? "guest") +
                (view === "Fan chat" ? "" : m.gameNo)
              }
              chat={view === "Fan chat"}
              matchId={m.id}
              messages={messages}
              {...fans}
            />
          ) : view === "Ball by ball" ? (
            balls.length ? (
              <Feed balls={balls} />
            ) : (
              <div className="empty">
                <div className="disc">
                  <Radio size={29} />
                </div>
                <h2>Waiting for the first ball</h2>
                <p>Each delivery will appear here once play begins.</p>
              </div>
            )
          ) : (
            <div className="p-6">
              <h2>
                {m.innings === 1 ? m.home : m.away} · Innings {m.innings}
              </h2>
              <dl>
                {[
                  ["Runs", m.runs],
                  ["Wickets", m.wickets],
                  ["Legal deliveries", m.legalBalls],
                  ["Overs", overs(m.legalBalls)],
                  ["Run rate", runRate(m.runs, m.legalBalls).toFixed(2)],
                  ["Target", m.target ?? "—"],
                ].map(([label, n]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{n}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </section>
        <aside
          className="match-side"
          aria-label="Predictions and match information"
        >
          <Predictions
            key={(m.gameNo ?? 1) + ":" + (fans.session?.user.id ?? "guest")}
            match={m}
            latestOver={balls[0]?.over ?? 0}
            {...fans}
          />
          <section className="panel details">
            <h2 className="flex items-center gap-2">
              <Info size={18} />
              Match info
            </h2>
            <dl>
              <div>
                <dt>Match ID</dt>
                <dd>{m.id}</dd>
              </div>
              <div>
                <dt>Format</dt>
                <dd>{m.oversLimit} overs per side</dd>
              </div>
              <div>
                <dt>Last delivery</dt>
                <dd>{m.lastSeq ? "#" + m.lastSeq : "None yet"}</dd>
              </div>
            </dl>
            <PushToggle
              matchId={m.id}
              session={fans.session}
              signIn={fans.signIn}
            />
            <label className="announce">
              <input
                type="checkbox"
                checked={announce}
                onChange={(e) => setAnnounce(e.target.checked)}
              />
              Announce scores to screen readers
            </label>
            <button
              onClick={() => setExpanded(!expanded)}
              aria-expanded={expanded}
            >
              How the demo works{" "}
              {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            {expanded && (
              <p>
                The automatic ball simulator plays two five-over innings. A new
                game starts after the chase. Wides and no-balls add runs without
                using a legal delivery.
              </p>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
}
function App() {
  const [recaps, setRecaps] = useState<Recap[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [session, setSession] = useState<Session>();
  const [update, setUpdate] = useState<Update>();
  const trigger = useRef<HTMLButtonElement>(null);
  const [match, setMatch] = useState<Match>();
  const [balls, setBalls] = useState<Delivery[]>([]);
  const [attempt, retry] = useState(0);
  const [status, setStatus] = useState(
    navigator.onLine ? "Connecting" : "Offline",
  );
  const [error, setError] = useState("");
  useEffect(
    () =>
      stream(
        ({ match, balls }) => {
          setMatch(match);
          setBalls(balls);
        },
        setStatus,
        setError,
        setUpdate,
        setMessages,
        (incoming) => setRecaps((prev) => mergeRecap(prev, incoming)),
      ),
    [attempt],
  );
  return (
    <>
      <a className="skip" href="#match">
        Skip to match
      </a>
      <header>
        <div className="shell flex items-center justify-between">
          <div className="brand">
            <Ball />
            Krikbuzz <em>Live</em>
          </div>
          <div className="flex gap-4 items-center">
            <span
              role="status"
              className="inline-flex gap-2 items-center text-xs font-semibold"
            >
              {status === "Connected" ? (
                <Activity size={16} color="#69ecc0" />
              ) : (
                <WifiOff size={15} />
              )}
              {status}
            </span>
            <Account
              session={session}
              setSession={setSession}
              trigger={trigger}
            />
          </div>
        </div>
      </header>
      <div className="shell">
        {error ? (
          <main id="match" tabIndex={-1} className="empty">
            <div role="alert">
              <h1>{error}</h1>
            </div>
            <button
              className="retry flex gap-2 mt-4"
              onClick={() => retry((n) => n + 1)}
            >
              <RefreshCw size={18} />
              Try again
            </button>
          </main>
        ) : match ? (
          <>
            {status !== "Connected" && (
              <div role="alert" className="mt-4 rounded-lg bg-amber-100 p-3">
                {status} · Last saved score, delivery #{match.lastSeq}
                {balls[0] && (
                  <div>
                    Recorded {new Date(balls[0].createdAtMs).toLocaleString()}
                  </div>
                )}
              </div>
            )}
            <Dashboard
              recaps={recaps.filter((r) => r.through <= match.lastSeq)}
              messages={messages}
              match={match}
              balls={balls}
              connected={status === "Connected"}
              session={session}
              update={update}
              signIn={() => trigger.current?.click()}
            />
          </>
        ) : (
          <main id="match" tabIndex={-1}>
            <div role="status" className="loading">
              <Radio size={24} /> Loading match…
            </div>
          </main>
        )}
        <OfflineAccess />
        <footer className="flex justify-between">
          <span>Krikbuzz Live</span>
          <a className="inline-flex gap-2 items-center" href="/api/health">
            API health <ArrowRight size={14} />
          </a>
        </footer>
      </div>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
