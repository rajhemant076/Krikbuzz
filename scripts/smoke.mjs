import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket } from "ws";
const base = new URL(process.argv[2] ?? "http://127.0.0.1:3000");
async function read(path) {
  const response = await fetch(new URL(path, base), {
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(response.status, 200, path);
  return response.json();
}
assert.deepEqual(await read("/api/health"), { status: "ok" });
const match = (await read("/api/matches")).find((m) => m.id === "demo");
assert.ok(match);
const since = match.lastSeq;
assert.ok(
  Array.isArray((await read("/api/matches/demo/balls?since=" + since)).balls),
);
const url = new URL("/ws?matchId=demo&since=" + since, base);
url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
const socket = new WebSocket(url, { handshakeTimeout: 8000 });
await once(socket, "open");
socket.close();
console.log(
  "Health, demo, history and WebSocket handshake passed at",
  base.origin,
);
