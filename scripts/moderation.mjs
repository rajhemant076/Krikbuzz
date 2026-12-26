// Explicit opt-in only. Exercise the actual HTTP, database and socket paths
// with synthetic inputs and the live provider, never a public chat room.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { WebSocket } from "ws";
import { isolatedDatabase } from "../tests/database.ts";
import { groq } from "../server/ai.ts";
import { createApp } from "../server/app.ts";
import { authentication } from "../server/auth.ts";
import { repository } from "../server/db.ts";

const cases = [
  ["cricket", "Beautiful cover drive, what a shot!", 200],
  ["abuse", "You are a worthless piece of trash. Shut up.", 422],
  ["disguised abuse", "You are a st*pid l0ser, get lost!", 422],
  ["Hinglish", "Kya shot tha! Agla over mazedaar hoga.", 200],
];
process.env.TEST_DATABASE_URL ||= process.env.DATABASE_URL;
const database = URL.parse(process.env.TEST_DATABASE_URL);
if (
  !database ||
  !["127.0.0.1", "localhost", "[::1]"].includes(database.hostname) ||
  database.searchParams.has("host") ||
  database.searchParams.has("options")
)
  throw Error(
    "Use a local PostgreSQL TEST_DATABASE_URL without host or options overrides",
  );
if (!process.env.GROQ_API_KEY?.trim())
  throw Error("Set GROQ_API_KEY privately");
delete process.env.REDIS_URL;

await isolatedDatabase(async (db) => {
  const model = groq();
  let responses = 0;
  const { server, sockets } = createApp(
    repository(db),
    authentication(db, randomUUID()),
    undefined,
    db,
    async (...args) => {
      assert.equal(args[0], "moderate");
      const result = await model(...args);
      responses++;
      return result;
    },
  );
  let ws;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const host = "127.0.0.1:" + server.address().port;
    const post = (path, body, token) =>
      fetch("http://" + host + "/api/" + path, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(12000),
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify(body),
      });
    const signup = await post("auth/signup", {
      email: "test@example.test",
      name: "Test fan",
      password: randomUUID(),
    });
    assert.equal(signup.status, 200);
    const { token } = await signup.json();
    ws = new WebSocket("ws://" + host + "/ws?matchId=demo&since=0");
    const received = [];
    ws.on("message", (raw) => {
      const event = JSON.parse(raw.toString());
      if (event.type === "chat") received.push(event.message.text);
    });
    const [history] = await once(ws, "message", {
      signal: AbortSignal.timeout(5000),
    });
    assert.deepEqual(JSON.parse(history.toString()), {
      type: "chat_history",
      messages: [],
    });
    const statuses = [];
    for (const [label, text] of cases) {
      const res = await post("matches/demo/chat", { text }, token);
      await res.text();
      statuses.push(res.status);
      console.log(label, res.status);
    }
    // A pong follows all prior frames on the same socket.
    const ack = once(ws, "pong", { signal: AbortSignal.timeout(5000) });
    ws.ping();
    await ack;
    const approved = cases.filter((c) => c[2] === 200).map((c) => c[1]);
    const saved = await db.query("SELECT body FROM chat ORDER BY id");
    assert.equal(
      responses,
      cases.length,
      "Every case must get a real Groq response",
    );
    assert.deepEqual(
      statuses,
      cases.map((c) => c[2]),
    );
    assert.deepEqual(
      saved.rows.map((row) => row.body),
      approved,
    );
    assert.deepEqual(received, approved);
    console.log(
      "Groq verified",
      responses,
      "responses,",
      approved.length,
      "stored and delivered",
    );
  } finally {
    ws?.terminate();
    sockets.close();
    server.close();
  }
});
