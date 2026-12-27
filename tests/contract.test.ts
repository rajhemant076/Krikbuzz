import { it, expect, describe, vi } from "vitest";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import SwaggerParser from "@apidevtools/swagger-parser";
import request from "supertest";
import { WebSocket } from "ws";
import { Pool } from "pg";
import { createApp } from "../server/app.js";
import { migrate, repository } from "../server/db.js";
import { ballSchema, bodies, matchSchema, overs } from "../shared/contract.js";
import fixture from "./fixtures.json";

const store = {
  matches: async () => [matchSchema.parse(fixture.match)],
  history: async (_id: string, since: number) =>
    fixture.balls.filter((b) => b.seq > since),
};
const { app } = createApp(store);
describe("API agreement", () => {
  it("identifies the deployed revision without changing the health body", async () => {
    try {
      const sha = "a".repeat(40);
      vi.stubEnv("RENDER_GIT_COMMIT", sha);
      await request(app).get("/api/health").expect("X-Release-Revision", sha)
        .expect(200, { status: "ok" });
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("trusts only the nearest forwarded address on Render", async () => {
    try {
      for (const render of ["true", undefined]) {
        vi.stubEnv("RENDER", render);
        const { app } = createApp(store);
        app.get("/ip", (req, res) => res.json(req.ips));
        await request(app)
          .get("/ip")
          .set("X-Forwarded-For", "192.0.2.9, 203.0.113.1")
          .expect(200, render ? ["203.0.113.1"] : []);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("validates the OpenAPI document and exact endpoints", async () => {
    const api = await SwaggerParser.validate("docs/openapi.json");
    expect(
      api.paths?.["/api/matches/{id}/simulate"]?.post?.responses,
    ).toHaveProperty("404");
    expect(api.paths?.["/ws"]?.get).toHaveProperty(
      "x-innings-summary-message.properties.highlights.maxItems",
      3,
    );
    expect(
      api.paths?.["/api/matches/{id}/leaderboard"]?.get?.responses,
    ).toHaveProperty("200.headers.X-Pending-Opener");
    expect(
      Object.entries(api.paths ?? {})
        .flatMap(([path, operation]) =>
          Object.keys(operation ?? {}).map((method) => method + " " + path),
        )
        .sort(),
    ).toEqual(
      [
        "get /api/health",
        "get /api/matches",
        "get /api/matches/{id}/balls",
        "get /ws",
        "post /api/auth/signup",
        "post /api/auth/login",
        "post /api/matches/{id}/predictions",
        "get /api/matches/{id}/leaderboard",
        "post /api/matches/{id}/chat",
        "post /api/matches/{id}/ask",
        "post /api/matches/{id}/simulate",
        "get /api/push/key",
        "post /api/push/subscribe",
        "delete /api/push/subscribe",
      ].sort(),
    );
    expect(api.paths?.["/api/push/key"]?.get?.responses).toHaveProperty(
      "200.headers.Cache-Control",
    );
  });
  it("validates request fixtures, roles and bucket spelling", () => {
    for (const name of Object.keys(bodies) as (keyof typeof bodies)[])
      expect(bodies[name].parse(fixture[name])).toEqual(fixture[name]);
    expect(
      bodies.signup.safeParse({ ...fixture.signup, role: "admin" }).success,
    ).toBe(false);
    for (const [, bucket] of fixture.bucketCases)
      expect(
        bodies.predictions.safeParse({ ...fixture.predictions, bucket })
          .success,
      ).toBe(true);
    expect(
      bodies.predictions.safeParse({ ...fixture.predictions, bucket: "11" })
        .success,
    ).toBe(false);
  });
  it("counts legal balls only", () => {
    expect(overs(fixture.balls.filter((b) => b.legal).length)).toBe("0.2");
    expect(overs(6)).toBe("1.0");
    expect(overs(17)).toBe("2.5");
  });
  it("returns exact health and demo shapes", async () => {
    await request(app).get("/api/health").expect(200, { status: "ok" });
    await request(app)
      .get("/api/matches")
      .expect(200, [matchSchema.parse(fixture.match)]);
  });
  it("returns all and only subsequent balls", async () => {
    await request(app)
      .get("/api/matches/demo/balls?since=1")
      .expect(200, { balls: fixture.balls.slice(1) });
    await request(app)
      .get("/api/matches/demo/balls?since=3")
      .expect(200, { balls: [] });
    await request(app).get("/api/matches/other/balls").expect(404);
  });
  it.each(["-1", "1.5", "hello", "9007199254740992"])(
    "rejects cursor %s",
    async (value) => {
      await request(app)
        .get("/api/matches/demo/balls?since=" + value)
        .expect(400);
    },
  );
  it("replays JSON frames on a real WebSocket connection", async () => {
    const { server, sockets } = createApp({
      ...store,
      matches: async () => [
        { ...matchSchema.parse(fixture.match), lastSeq: 3 },
      ],
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const ws = new WebSocket(
      "ws://127.0.0.1:" +
        (server.address() as AddressInfo).port +
        "/ws?matchId=demo&since=" +
        fixture.replay.since,
    );
    try {
      const received = await new Promise<unknown[]>((resolve, reject) => {
        const frames: unknown[] = [];
        ws.on("error", reject);
        ws.on("message", (data) => {
          frames.push(JSON.parse(data.toString()));
          if (frames.length === 2) resolve(frames);
        });
      });
      expect(received.map((b) => ballSchema.parse(b).seq)).toEqual(
        fixture.replay.expected,
      );
    } finally {
      ws.terminate();
      sockets.close();
      server.close();
    }
  });
});
it.skipIf(!process.env.TEST_DATABASE_URL)(
  "migrates twice and queries ordered PostgreSQL history",
  async () => {
    const schema = "test_" + crypto.randomUUID().replaceAll("-", "");
    const db = new Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: "-c search_path=" + schema,
    });
    await db.query("CREATE SCHEMA " + schema);
    try {
      await migrate(db);
      await migrate(db);
      expect(await repository(db).matches()).toEqual([fixture.match]);
      await db.query(
        "INSERT INTO balls VALUES ('demo',3,0,true,true),('demo',1,1,false,false),('demo',2,4,true,false)",
      );
      expect(await repository(db).history("demo", 1)).toEqual(
        fixture.balls.slice(1),
      );
    } finally {
      await db.query("DROP SCHEMA " + schema + " CASCADE");
      await db.end();
    }
  },
);
