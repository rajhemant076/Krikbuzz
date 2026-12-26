import { useEffect, useState } from "react";
import { Trophy, Target, LockKeyhole } from "lucide-react";
import {
  buckets,
  openerSchema,
  nextOver,
  targetGame,
  type Ranking,
  type Prediction,
  type PickInput,
} from "../shared/predictions";
import type { Match } from "../shared/contract";
import type { Session } from "./Account";
import "./predictions.css";

export type Update = { gameNo: number; rows: Ranking[] };
export type FanProps = {
  session?: Session;
  connected: boolean;
  update?: Update;
  signIn: () => void;
};

function Form({
  session,
  connected,
  signIn,
  match,
  target,
  existing,
  refresh,
}: FanProps & {
  match: Match;
  target: NonNullable<Match["predictionTarget"]>;
  existing?: Prediction;
  refresh: () => void;
}) {
  const [choice, select] = useState<PickInput["bucket"]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<Prediction>();
  const accepted = existing ?? saved;
  const gameNo = targetGame(match.gameNo ?? 1, match.innings, target);
  async function save() {
    if (!session || !choice || busy || !connected) return;
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/matches/" + match.id + "/predictions", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + session.token,
          "Content-Type": "application/json",
          "X-Game-No": String(gameNo),
        },
        body: JSON.stringify({ ...target, bucket: choice }),
        signal: AbortSignal.timeout(7000),
      });
      const data = await r.json();
      if (r.ok) setSaved(data);
      else setError(data.error ?? "Could not save your pick.");
    } catch {
      setError("Could not confirm your pick. Check your connection.");
    } finally {
      setBusy(false);
      refresh();
    }
  }
  return (
    <>
      <p>
        {gameNo !== (match.gameNo ?? 1) && <b>Next game {gameNo} · </b>}
        {target.innings === 1 ? match.home : match.away} · Innings{" "}
        {target.innings} · Over {target.over}
      </p>
      {accepted ? (
        <div role="status" className="receipt">
          <LockKeyhole size={15} />
          Pick saved · {accepted.bucket} runs
        </div>
      ) : session?.user.role === "admin" ? (
        <p>Only fan accounts can predict.</p>
      ) : (
        <>
          <div
            className="buckets"
            role="group"
            aria-label="Runs in the next over"
          >
            {buckets.map((b) => (
              <button
                key={b}
                aria-pressed={choice === b}
                disabled={busy || !connected}
                onClick={() => select(b)}
              >
                {b}
              </button>
            ))}
          </div>
          {session ? (
            <button
              className="submit-pick"
              disabled={!choice || busy || !connected}
              onClick={save}
            >
              {busy
                ? "Saving…"
                : connected
                  ? "Lock prediction"
                  : "Waiting for connection"}
            </button>
          ) : (
            <button className="submit-pick" onClick={signIn}>
              Sign in to predict
            </button>
          )}
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </>
  );
}
export function Predictions({
  match,
  latestOver,
  ...props
}: FanProps & { match: Match; latestOver: number }) {
  const { session, connected, update } = props;
  const [personal, setPersonal] = useState<Ranking[]>();
  const [opener, setOpener] = useState<Prediction>();
  const [error, setError] = useState(false);
  const [revision, refresh] = useState(0);
  const game = match.gameNo ?? 1;
  const target = nextOver(
    match.innings,
    latestOver,
    match.oversLimit,
    !!match.end,
  );
  const liveRows = update?.gameNo === game ? update.rows : undefined;
  const closing = Math.floor(match.legalBalls / 6);
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    setError(false);
    fetch("/api/matches/" + match.id + "/leaderboard", {
      headers: session ? { Authorization: "Bearer " + session.token } : {},
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const header = r.headers.get("X-Pending-Opener");
        return {
          rows: (await r.json()) as Ranking[],
          next: header ? openerSchema.parse(JSON.parse(header)) : undefined,
        };
      })
      .then(({ rows, next }) => {
        if (!controller.signal.aborted) {
          setPersonal(rows);
          setOpener(next);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [
    connected,
    session,
    revision,
    match.id,
    match.end,
    closing,
    session ? liveRows : undefined,
  ]);
  const own = personal?.find((row) => row.userId === session?.user.id);
  const picks = own?.picks ?? [];
  const existing = (opener ? [opener, ...picks] : picks).find(
    (p) =>
      p.gameNo === targetGame(game, match.innings, target) &&
      p.innings === target.innings &&
      p.over === target.over,
  );
  const last = picks.find((p) => p !== existing);
  const rows = liveRows ?? personal;
  return (
    <div className="predictions" id="predict" tabIndex={-1}>
      <section className="panel pick">
        <h2>
          <Target size={19} />
          Predict next over
        </h2>
        <Form
          key={target.innings + "-" + target.over}
          {...props}
          match={match}
          target={target}
          existing={existing}
          refresh={() => refresh((v) => v + 1)}
        />
        {last && (
          <p className="result" role="status">
            Innings {last.innings} · Over {last.over} · {last.bucket} runs
            <br />
            {last.state === "pending"
              ? "Locked · awaiting result"
              : last.state === "void"
                ? "Over incomplete · no points"
                : last.actualRuns + " runs scored · +" + last.points + " pts"}
          </p>
        )}
        <p className="rules">
          10 pts for exact · 3 for adjacent · Extras count
        </p>
      </section>
      <section className="panel board">
        <h2>
          <Trophy size={19} />
          Leaderboard
        </h2>
        <p>Game {game} · Both innings</p>
        {error && (
          <button onClick={() => refresh((v) => v + 1)}>
            Retry leaderboard
          </button>
        )}
        {!rows ? (
          !error && <p>Loading standings…</p>
        ) : rows.length === 0 ? (
          <p className="rules">No picks yet. Be the first to play.</p>
        ) : (
          <div
            className="rank-list"
            role="region"
            aria-label="Standings"
            tabIndex={0}
          >
            <table aria-label="Live leaderboard">
              <thead>
                <tr>
                  <th scope="col">Rank</th>
                  <th scope="col">Fan</th>
                  <th scope="col">Pts</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.userId}
                    className={r.userId === session?.user.id ? "me" : ""}
                  >
                    <td>{r.rank}</td>
                    <td>
                      {r.name}
                      {r.userId === session?.user.id ? " (you)" : ""}
                    </td>
                    <td>{r.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
