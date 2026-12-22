import { useEffect, useState } from "react";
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
import { matchSchema, overs, type Match } from "../shared/contract";
import "./style.css";
import { deliverySchema, runRate, type Delivery } from "../shared/cricket";
import { Feed, matchNote } from "./feed";
import { Account } from "./Account";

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
function Dashboard({ match: m, balls }: { match: Match; balls: Delivery[] }) {
  const [view, setView] = useState("Ball by ball");
  const [expanded, setExpanded] = useState(false);
  const waiting = m.status === "waiting";
  return (
    <main>
      <div className="flex items-center justify-between mb-5">
        <h1>Match centre</h1>
        <span className="tag">DEMO · GAME {m.gameNo ?? 1}</span>
      </div>
      <section className="hero" aria-label="Scoreboard">
        <Field />
        <div className="relative">
          <div className="eyebrow flex items-center gap-2">
            <i />
            {waiting ? "AWAITING FIRST BALL" : m.status.toUpperCase()}
          </div>
          <div className="sides">
            <Team name={m.home} />
            <span className="vs">vs</span>
            <Team name={m.away} />
          </div>
          <div
            className="flex items-baseline gap-4"
            aria-live="polite"
            aria-atomic="true"
          >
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
        </div>
      </section>
      <div className="grid gap-5 mt-5 md:grid-cols-[1.9fr_1fr]">
        <section className="panel">
          <div className="tabs">
            {["Ball by ball", "Scorecard"].map((t) => (
              <button
                key={t}
                aria-pressed={view === t}
                onClick={() => setView(t)}
              >
                {t}
              </button>
            ))}
          </div>
          {view === "Ball by ball" ? (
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
      </div>
    </main>
  );
}
function App() {
  const [match, setMatch] = useState<Match>();
  const [balls, setBalls] = useState<Delivery[]>([]);
  const [attempt, retry] = useState(0);
  const [status, setStatus] = useState("Connecting");
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    let socket: WebSocket | undefined;
    let reconnect: number | undefined;
    let last: number | undefined;
    setError("");
    setStatus("Connecting");
    async function connect() {
      try {
        const r = await fetch("/api/matches", { signal: abort.signal });
        if (!r.ok) throw Error();
        const m = matchSchema
          .array()
          .parse(await r.json())
          .find((m) => m.id === "demo");
        if (abort.signal.aborted) return;
        if (!m) {
          setError("No demo match scheduled");
          setStatus("Unavailable");
          return;
        }
        if (last === undefined) {
          const history = await fetch(
            "/api/matches/demo/balls?since=" + Math.max(0, m.lastSeq - 12),
            { signal: abort.signal },
          );
          if (!history.ok) throw Error();
          const recent = deliverySchema
            .array()
            .parse((await history.json()).balls);
          if (abort.signal.aborted) return;
          setBalls(
            recent
              .filter((b) => b.seq <= m.lastSeq && b.gameNo === m.gameNo)
              .reverse(),
          );
          last = m.lastSeq;
          setMatch(m);
        }
        const url = new URL("/ws", location.href);
        url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
        url.search = new URLSearchParams({
          matchId: m.id,
          since: String(last),
        }).toString();
        socket = new WebSocket(url);
        socket.onopen = () => setStatus("Connected");
        socket.onmessage = ({ data }) => {
          if (abort.signal.aborted || last === undefined) return;
          const event = JSON.parse(data);
          if (event.type !== "ball") return;
          const result = deliverySchema.safeParse(event);
          if (!result.success || result.data.seq > last + 1) {
            socket?.close();
            return;
          }
          const b = result.data;
          if (b.seq <= last) return;
          last = b.seq;
          const s = b.scoreAfter;
          setMatch({
            ...m,
            ...s,
            status: "live",
            lastSeq: b.seq,
            runRate: runRate(s.runs, s.legalBalls),
          });
          setBalls((old) =>
            [b, ...old.filter((prev) => prev.gameNo === b.gameNo)].slice(0, 12),
          );
        };
        socket.onclose = () => {
          if (abort.signal.aborted) return;
          setStatus("Reconnecting");
          reconnect = window.setTimeout(connect, 3000);
        };
      } catch {
        if (!abort.signal.aborted) {
          setError("Could not load the match");
          setStatus("Offline");
        }
      }
    }
    void connect();
    return () => {
      abort.abort();
      socket?.close();
      clearTimeout(reconnect);
    };
  }, [attempt]);
  return (
    <>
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
            <Account />
          </div>
        </div>
      </header>
      <div className="shell">
        {error ? (
          <main className="empty">
            <h1>{error}</h1>
            <button
              className="flex gap-2 mt-4"
              onClick={() => retry((n) => n + 1)}
            >
              <RefreshCw size={18} />
              Try again
            </button>
          </main>
        ) : match ? (
          <Dashboard match={match} balls={balls} />
        ) : (
          <main role="status">Loading match…</main>
        )}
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
