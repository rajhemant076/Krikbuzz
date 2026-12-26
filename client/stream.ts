import { matchSchema, type Match } from "../shared/contract";
import { deliverySchema, runRate, type Delivery } from "../shared/cricket";
import { z } from "zod";
import { messageSchema, type ChatMessage } from "../shared/chat";
import type { Update } from "./Predictions";
import { nextOver, leaderboardSchema } from "../shared/predictions";
import { recapSchema, type Recap } from "../shared/recap";
const key = "krikbuzz:demo:v1";
const schema = z.object({
  match: matchSchema,
  balls: deliverySchema.array().max(12),
});
type Snapshot = { match: Match; balls: Delivery[] };
function restore() {
  try {
    const snapshot = schema.parse(
      JSON.parse(localStorage.getItem(key) ?? "null"),
    );
    if (
      snapshot.match.id === "demo" &&
      snapshot.balls[0]?.seq === snapshot.match.lastSeq
    )
      return snapshot;
  } catch {
    /* Storage may be disabled or outdated. */
  }
}
export function stream(
  render: (snapshot: Snapshot) => void,
  status: (value: string) => void,
  failed: (value: string) => void,
  leaderboard: (update?: Update) => void,
  chat: (messages: ChatMessage[]) => void,
  recap: (value: Recap) => void,
) {
  let messages: ChatMessage[] = [];
  let snapshot = restore();
  if (snapshot) render(snapshot);
  let round = 0,
    attempt = 0,
    closed = false;
  let retry: number,
    rescue: number,
    watch: number,
    request: AbortController | undefined,
    socket: WebSocket | undefined;
  function commit(next: Snapshot) {
    snapshot = next;
    render(next);
    try {
      // Only the public score and deliveries belong in persistent storage.
      localStorage.setItem(key, JSON.stringify(schema.parse(next)));
    } catch {
      /* Continue in memory. */
    }
  }
  function cancel() {
    round++;
    clearTimeout(retry);
    clearTimeout(rescue);
    clearTimeout(watch);
    request?.abort();
    socket?.close();
  }
  function reconnect() {
    cancel();
    if (closed) return;
    status(navigator.onLine ? "Reconnecting" : "Offline");
    if (!snapshot) failed("Could not load the match. Retrying…");
    retry = window.setTimeout(
      connect,
      Math.min(12000, 500 * 2 ** Math.min(5, attempt++)) *
        (0.75 + Math.random() * 0.5),
    );
  }
  async function connect() {
    cancel();
    if (closed) return;
    const id = round;
    if (!navigator.onLine) {
      status("Offline");
      if (!snapshot) failed("No score saved yet. Go online to load the match.");
      return;
    }
    request = new AbortController();
    const options = { signal: request.signal, cache: "no-store" as const };
    watch = window.setTimeout(reconnect, 15000);
    try {
      const response = await fetch("/api/matches", options);
      if (!response.ok) throw Error();
      const m = matchSchema
        .array()
        .parse(await response.json())
        .find((m) => m.id === "demo");
      if (!m || id !== round) {
        if (id === round) reconnect();
        return;
      }
      if (!snapshot || snapshot.match.lastSeq > m.lastSeq) {
        const history = await fetch(
          "/api/matches/demo/balls?since=" + Math.max(0, m.lastSeq - 12),
          options,
        );
        if (!history.ok) throw Error();
        const recent = deliverySchema
          .array()
          .parse((await history.json()).balls);
        if (id !== round) return;
        commit({
          match: m,
          balls: recent
            .filter((b) => b.seq <= m.lastSeq && b.gameNo === m.gameNo)
            .reverse(),
        });
      }
      failed("");
      const url = new URL("/ws", location.href);
      url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
      url.search = new URLSearchParams({
        matchId: m.id,
        since: String(snapshot!.match.lastSeq),
      }).toString();
      socket = new WebSocket(url);
      // Start recovery early enough to allow a slow HTTP round trip.
      // HTTP and WS use the same cursor;
      // only an actual socket frame may extend the socket silence deadline.
      // A delayed frame shouldn't postpone the next recovery by the same
      // amount. Subtract only excess delay relative to recent arrivals on
      // this connection. A fixed difference between the clocks cancels out.
      const offsets: number[] = [];
      let recovery: AbortController | undefined;
      const armRescue = (ball?: Delivery) => {
        clearTimeout(rescue);
        recovery?.abort();
        let excess = 0;
        if (ball && ball.seq > m.lastSeq) {
          const offset = performance.now() - ball.createdAtMs;
          offsets.push(offset);
          if (offsets.length > 12) offsets.shift();
          excess = offset - Math.min(...offsets);
        }
        const recover = async (retryEmpty: boolean) => {
          if (id !== round || !snapshot || !navigator.onLine) return;
          const since = snapshot.match.lastSeq;
          const controller = (recovery = new AbortController());
          try {
            const response = await fetch(
              "/api/matches/demo/balls?since=" + since,
              {
                ...options,
                signal: AbortSignal.any([options.signal, controller.signal]),
              },
            );
            if (!response.ok) return;
            const rows = deliverySchema
              .array()
              .parse((await response.json()).balls);
            if (id !== round || controller.signal.aborted) return;
            // The first read can race a delayed commit. Retry only once
            // while the cursor is unchanged, then leave it to the watchdog.
            if (
              !rows.length &&
              retryEmpty &&
              snapshot.match.lastSeq === since
            ) {
              rescue = window.setTimeout(() => void recover(false), 250);
            }
            for (const b of rows) {
              if (id !== round) return;
              accept(b);
            }
          } catch {
            // The WebSocket watchdog remains responsible for reconnects.
          }
        };
        rescue = window.setTimeout(
          () => void recover(true),
          Math.max(250, 2200 - excess) + Math.random() * 75,
        );
      };
      const progress = () => {
        clearTimeout(watch);
        watch = window.setTimeout(reconnect, 10000);
        status(
          snapshot!.match.lastSeq < m.lastSeq ? "Catching up" : "Connected",
        );
      };
      const accept = (b: Delivery) => {
        if (!snapshot || b.seq <= snapshot.match.lastSeq) return;
        if (b.seq !== snapshot.match.lastSeq + 1) return reconnect();
        const s = b.scoreAfter;
        commit({
          match: {
            ...m,
            ...s,
            status: "live",
            lastSeq: b.seq,
            runRate: runRate(s.runs, s.legalBalls),
            predictionTarget: nextOver(
              s.innings,
              b.over,
              m.oversLimit,
              !!s.end,
            ),
          },
          balls: [
            b,
            ...snapshot.balls.filter((prev) => prev.gameNo === b.gameNo),
          ].slice(0, 12),
        });
        attempt = 0;
        armRescue(b);
      };
      socket.onopen = () => {
        if (id === round) {
          leaderboard();
          progress();
          armRescue();
        }
      };
      socket.onclose = () => {
        if (id === round) reconnect();
      };
      socket.onmessage = ({ data }) => {
        if (id !== round || !snapshot) return;
        try {
          const raw = JSON.parse(data);
          if (raw.type === "innings_summary") {
            const result = recapSchema.safeParse(raw);
            if (result.success) recap(result.data);
            return;
          }
          if (raw.type === "chat" || raw.type === "chat_history") {
            const incoming = messageSchema
              .array()
              .parse(raw.type === "chat" ? [raw.message] : raw.messages);
            const merged = new Map(
              [...messages, ...incoming].map((m) => [m.id, m]),
            );
            messages = [...merged.values()]
              .sort(
                (a, b) => a.id.length - b.id.length || a.id.localeCompare(b.id),
              )
              .slice(-40);
            chat(messages);
            return;
          }
          if (raw.type === "commentary" && typeof raw.commentary === "string") {
            const balls = snapshot.balls.map((b) =>
              b.seq === raw.ballSeq
                ? { ...b, commentary: raw.commentary, source: "ai" as const }
                : b,
            );
            commit({ ...snapshot, balls });
            return;
          }
          if (raw.type === "leaderboard") {
            const update = leaderboardSchema.safeParse(raw);
            if (update.success) leaderboard(update.data);
            return;
          }
          if (raw.type !== "ball") return;
          const b = deliverySchema.parse(raw);
          accept(b);
          if (id === round) progress();
        } catch {
          reconnect();
        }
      };
    } catch {
      if (id === round) reconnect();
    }
  }
  window.addEventListener("online", connect);
  window.addEventListener("offline", reconnect);
  void connect();
  return () => {
    closed = true;
    cancel();
    window.removeEventListener("online", connect);
    window.removeEventListener("offline", reconnect);
  };
}
