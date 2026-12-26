import type { IncomingMessage, Server } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";
import type { repository } from "./db.js";
import type { simulator } from "./simulator.js";
import type { Ranking } from "../shared/predictions.js";
import { completed } from "./predictions.js";
import type { ChatMessage, SideEvent } from "../shared/chat.js";
import { relay, type Broadcast } from "./relay.js";
import { cursor } from "../shared/contract.js";
type Store = ReturnType<typeof repository>;
type Dispatch = {
  publishedAtMs?: number;
  hubAtMs: number;
  path: "local" | "redis" | "history";
};
type Peer = {
  match: string;
  alive: boolean;
  pulse: (seq: number) => void;
  advance: (seq: number, frame?: string, dispatch?: Dispatch) => void;
};

// The two workers share a host clock and egress. Interleave the publisher's
// writes with its Redis peer's rather than starting both bursts together.
// Keep late notifications and small rooms on the immediate path.
export function waveSchedule(size: number, dispatch: Dispatch) {
  if (size === 0) return [];
  if (size <= 6) return [0];
  const age = Math.max(
    0,
    dispatch.hubAtMs - (dispatch.publishedAtMs ?? dispatch.hubAtMs),
  );
  if (age >= 64) return [0];
  const count = Math.min(8, Math.ceil(size / 4));
  const phase = dispatch.path === "redis" ? 4 : 0;
  const start = (phase - (age % 8) + 8) % 8;
  return Array.from({ length: count }, (_, i) => start + 8 * i);
}

// A moving high-water mark replaces an unbounded per-socket replay queue.
// Only one reader per peer may advance the contiguous cursor.
function peer(
  ws: WebSocket,
  match: string,
  since: number,
  history: Store["history"],
  timed: boolean,
): Peer {
  let last = since,
    target = since,
    reading = false;
  function write(seq: number, frame: string, dispatch: Dispatch) {
    if (seq !== last + 1) throw Error("Non-contiguous history");
    // Same send path for all peers. Only opt-in probes receive additive timing metadata.
    if (timed) {
      const timing = {
        ...dispatch,
        bufferedBytes: ws.bufferedAmount,
        enqueueAtMs: Date.now(),
      };
      frame = frame.slice(0, -1) + ',"timing":' + JSON.stringify(timing) + "}";
    }
    ws.send(frame, { compress: true });
    last = seq;
  }
  async function drain() {
    reading = true;
    try {
      while (last < target && ws.readyState === WebSocket.OPEN) {
        const rows = await history(match, last, 128);
        const dispatch: Dispatch = { path: "history", hubAtMs: Date.now() };
        if (!rows.length) throw Error("Missing committed delivery");
        for (const row of rows) {
          if (row.seq > target) break;
          const deadline = Date.now() + 5000;
          while (ws.bufferedAmount > 256 * 1024) {
            if (Date.now() >= deadline) {
              ws.close(1013, "Slow reader");
              return;
            }
            await delay(25);
          }
          if (ws.readyState !== WebSocket.OPEN) return;
          write(row.seq, JSON.stringify(row), dispatch);
        }
      }
    } catch {
      ws.close(1011, "Replay unavailable");
    } finally {
      reading = false;
    }
  }
  return {
    match,
    alive: true,
    pulse(seq) {
      if (
        !reading &&
        last === seq &&
        ws.readyState === WebSocket.OPEN &&
        !ws.bufferedAmount
      )
        ws.ping("demo:" + seq);
    },
    advance(seq, frame, dispatch) {
      if (seq <= last || ws.readyState !== WebSocket.OPEN) return;
      target = Math.max(target, seq);
      if (reading) return;
      if (
        frame &&
        dispatch &&
        seq === last + 1 &&
        ws.bufferedAmount < 256 * 1024
      )
        write(seq, frame, dispatch);
      else void drain();
    },
  };
}

export function liveHub(
  server: Server,
  store: Store,
  demo?: Pick<ReturnType<typeof simulator>, "subscribe">,
  readBoard?: (id: string) => Promise<Ranking[]>,
  readChat?: (id: string) => Promise<ChatMessage[]>,
  readRecaps?: (id: string) => Promise<import("../shared/recap.js").Recap[]>,
) {
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
    // Reduce synchronized scorecard bursts without sharing compression state
    // between messages. Plain WebSocket clients keep the same JSON contract.
    perMessageDeflate: {
      serverNoContextTakeover: true,
      clientNoContextTakeover: true,
      zlibDeflateOptions: { level: 1, memLevel: 4, windowBits: 10 },
      threshold: 256,
      concurrencyLimit: 4,
    },
  });
  const peers = new Map<WebSocket, Peer>();
  // Connections at the same cursor share a single in-flight database read.
  // Never retain settled pages: later reads must include newly committed balls.
  const inflight = new Map<string, ReturnType<Store["history"]>>();
  const history: Store["history"] = (match, after, limit) => {
    const key = JSON.stringify([match, after, limit]);
    const pending = inflight.get(key);
    if (pending) return pending;
    const read = store
      .history(match, after, limit)
      .finally(() => inflight.delete(key));
    inflight.set(key, read);
    return read;
  };
  const bus = relay(deliver);
  // A large room otherwise sends every frame in a single burst. Bound the
  // scheduled spread independently of room size, even without compression.
  // Flush before a following event so commentary cannot overtake its ball.
  const pending = new Map<string, () => void>();
  // A tiny control frame ahead of the next two-second demo beat keeps
  // idle links active. It never advances the cursor or delays a ball.
  let pulses: NodeJS.Timeout[] = [];
  function schedulePulses(room: Peer[], seq: number, waves: number) {
    pulses.forEach((timer) => clearTimeout(timer));
    pulses = [];
    for (let i = 0; i < waves; i++) {
      pulses.push(
        setTimeout(
          () => {
            for (let j = i; j < room.length; j += waves) room[j].pulse(seq);
          },
          1500 + i * 40,
        ).unref(),
      );
    }
  }
  function fanout(id: string, seq: number, frame: string, dispatch: Dispatch) {
    const room = Array.from(peers.values()).filter((p) => p.match === id);
    const schedule = waveSchedule(room.length, dispatch);
    const waves = schedule.length;
    if (id === "demo") schedulePulses(room, seq, waves);
    let timer: NodeJS.Timeout | undefined;
    let next = 0;
    function send() {
      for (let i = next; i < room.length; i += waves)
        room[(i + seq) % room.length].advance(seq, frame, dispatch);
      if (++next === waves) pending.delete(id);
    }
    if (!waves) return;
    // Keep only one outstanding timer. If the loop stalls, don't fire a
    // backlog of expired timers together. Cap the deliberate wait at 64 ms.
    function step() {
      send();
      if (next === waves) return;
      const elapsed = Date.now() - dispatch.hubAtMs;
      if (elapsed >= 64) return pending.get(id)?.();
      const spacing = schedule[next] - schedule[next - 1];
      timer = setTimeout(step, Math.min(spacing, 64 - elapsed)).unref();
    }
    pending.set(id, () => {
      clearTimeout(timer);
      while (next < waves) send();
    });
    if (schedule[0]) timer = setTimeout(step, schedule[0]).unref();
    else step();
  }
  function deliver(
    id: string,
    event: Broadcast,
    publishedAtMs?: number,
    path: Dispatch["path"] = "redis",
  ) {
    pending.get(id)?.();
    if (event.type === "refresh") return void refreshBoard(id, event.gameNo);
    if (event.type === "ball") {
      const dispatch: Dispatch = { publishedAtMs, hubAtMs: Date.now(), path };
      const frame = JSON.stringify(event);
      fanout(id, event.seq, frame, dispatch);
      if (completed(event) || event.scoreAfter.end)
        void refreshBoard(id, event.gameNo);
      return;
    }
    const payload = JSON.stringify(event);
    for (const [ws, p] of peers)
      if (
        p.match === id &&
        ws.readyState === WebSocket.OPEN &&
        ws.bufferedAmount < 256 * 1024
      )
        ws.send(payload, { compress: false });
  }
  const boundaries = new WeakMap<IncomingMessage, number>();
  sockets.on("headers", (headers, req) => {
    headers.push(
      "X-Replay-Through: " + boundaries.get(req),
      "X-Hub-Id: " + bus.origin,
      "X-Fanout: " + bus.state(),
    );
  });
  const versions = new Map<string, number>();
  async function publishLeaderboard(id: string, gameNo: number) {
    bus.send(id, { type: "refresh", gameNo });
    await refreshBoard(id, gameNo);
  }
  async function refreshBoard(id: string, gameNo: number) {
    if (!readBoard || !peers.size) return;
    // A future game's opening pick must not relabel the current standings.
    try {
      const match = (await store.matches()).find((m) => m.id === id);
      if (!match || (match.gameNo ?? 1) !== gameNo) return;
    } catch {
      console.warn("Leaderboard game unavailable");
      return;
    }
    const version = (versions.get(id) ?? 0) + 1;
    versions.set(id, version);
    try {
      const rows = await readBoard(id);
      if (versions.get(id) !== version || !rows.length) return;
      const frame = JSON.stringify({ type: "leaderboard", gameNo, rows });
      pending.get(id)?.();
      for (const [ws, p] of peers) {
        if (
          p.match === id &&
          ws.readyState === WebSocket.OPEN &&
          ws.bufferedAmount < 256 * 1024
        )
          ws.send(frame, { compress: false });
      }
    } catch {
      console.warn("Leaderboard refresh failed");
    }
  }
  function publish(
    id: string,
    event: Exclude<SideEvent, { type: "chat_history" }>,
  ) {
    deliver(id, event);
    bus.send(id, event);
  }
  const off = demo?.subscribe((ball) => {
    const publishedAtMs = Date.now();
    // Start the asynchronous peer notification before iterating local sockets.
    bus.send("demo", ball, publishedAtMs);
    deliver("demo", ball, publishedAtMs, "local");
  });
  server.on("upgrade", async (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    const reject = (status: string) =>
      socket.end("HTTP/1.1 " + status + "\r\nConnection: close\r\n\r\n");
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const id = url.searchParams.get("matchId");
      const since = cursor.safeParse(url.searchParams.get("since") ?? "0");
      if (url.pathname !== "/ws" || !id || !since.success)
        return reject("400 Bad Request");
      const match = (await store.matches()).find((m) => m.id === id);
      if (!match) return reject("404 Not Found");
      if (since.data > match.lastSeq) return reject("409 Conflict");
      boundaries.set(req, match.lastSeq);
      sockets.handleUpgrade(req, socket, head, (ws) => {
        const p = peer(
          ws,
          id,
          since.data,
          history,
          req.headers["x-delivery-timing"] === "1",
        );
        peers.set(ws, p);
        ws.once("close", () => peers.delete(ws));
        ws.on("error", () => ws.terminate());
        ws.on("pong", () => {
          p.alive = true;
        });
        p.advance(match.lastSeq);
        if (readRecaps)
          void readRecaps(id)
            .then((recaps) => {
              for (const recap of recaps)
                if (ws.readyState === WebSocket.OPEN)
                  ws.send(JSON.stringify(recap), { compress: false });
            })
            .catch(() => console.warn("Summary history unavailable"));
        if (readChat)
          void readChat(id)
            .then((messages) => {
              if (ws.readyState === WebSocket.OPEN)
                ws.send(JSON.stringify({ type: "chat_history", messages }), {
                  compress: false,
                });
            })
            .catch(() => ws.close(1011, "Chat history unavailable"));
      });
    } catch {
      reject("503 Service Unavailable");
    }
  });
  // Repair lost notifications (including a commit during handshake) with one shared read.
  let checking = false;
  const repair = setInterval(async () => {
    if (checking || !peers.size) return;
    checking = true;
    try {
      const heads = new Map(
        (await store.matches()).map((m) => [m.id, m.lastSeq]),
      );
      for (const p of peers.values())
        if (!pending.has(p.match)) p.advance(heads.get(p.match) ?? 0);
    } catch {
      /* transient database failure, retry at next check */
    } finally {
      checking = false;
    }
  }, 250);
  const heartbeat = setInterval(() => {
    for (const [ws, p] of peers) {
      if (!p.alive) {
        ws.terminate();
        continue;
      }
      p.alive = false;
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }
  }, 15000);
  repair.unref();
  heartbeat.unref();
  server.once("close", () => {
    pulses.forEach((timer) => clearTimeout(timer));
    for (const flush of pending.values()) flush();
    clearInterval(heartbeat);
    clearInterval(repair);
    off?.();
    bus.close();
  });
  return Object.assign(sockets, { publishLeaderboard, publish });
}
