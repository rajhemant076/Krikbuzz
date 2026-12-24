import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { WebSocket } from "ws";
import { setTimeout as wait } from "node:timers/promises";
if (!process.env.TEST_DATABASE_URL)
  throw Error("Set TEST_DATABASE_URL to an isolated test database");
const url = new URL(process.env.TEST_DATABASE_URL);
const db = new Pool({ connectionString: url.href });
const schema = "restart_" + randomUUID().replaceAll("-", "");
await db.query("CREATE SCHEMA " + schema);
url.searchParams.set("options", "-c search_path=" + schema);
const port = Number(process.env.TEST_PORT ?? 3198);
let child;
async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) {
    const closed = once(child, "exit");
    child.kill();
    await closed;
  }
}
async function start() {
  child = spawn(process.execPath, ["dist/server/index.js"], {
    windowsHide: true,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      DATABASE_URL: url.href,
      JWT_SECRET: randomUUID(),
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await Promise.race([
    once(child.stdout, "data"),
    once(child, "exit").then(() => {
      throw Error("Server stopped before startup");
    }),
  ]);
}
async function get(path) {
  const res = await fetch("http://127.0.0.1:" + port + path, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(res.status, 200);
  return res.json();
}
async function collect(since, count) {
  const ws = new WebSocket(
    "ws://127.0.0.1:" + port + "/ws?matchId=demo&since=" + since,
  );
  const events = [];
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Timed out waiting for deliveries")),
        count * 3000 + 5000,
      );
      ws.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      ws.on("message", (msg) => {
        const event = JSON.parse(msg.toString());
        if (event.type !== "ball") return;
        events.push(event);
        if (events.length === count) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    events.forEach((ball, i) => assert.equal(ball.seq, since + i + 1));
    return events;
  } finally {
    ws.terminate();
  }
}
try {
  await start();
  const first = await collect(0, 4);
  await stop();
  await wait(400);
  await start();
  const last = await collect(3, 4);
  assert.deepEqual(last[0], first[3]);
  const all = [...first, ...last.slice(1)];
  const { balls } = await get("/api/matches/demo/balls?since=0");
  assert.deepEqual(balls.slice(0, 7), all);
  const [match] = await get("/api/matches");
  assert.equal(match.lastSeq, 7);
  assert.equal(match.runs, all[6].scoreAfter.runs);
  const intervals = all
    .slice(1)
    .map((ball, i) => ball.createdAtMs - all[i].createdAtMs);
  console.log("Restart and replay passed, creation gaps (ms)", intervals);
  assert.ok(intervals.every((n, i) => n > 0 && (i === 3 || n <= 3000)));
} finally {
  await stop();
  await db.query("DROP SCHEMA " + schema + " CASCADE");
  await db.end();
}
