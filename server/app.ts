import express from "express";
import { pipeline } from "node:stream/promises";
import { rateLimit } from "express-rate-limit";
import { sharedLimit } from "./limits.js";
import { answer } from "./ask.js";
import { recentRecaps } from "./recap.js";
import { createServer } from "node:http";
import { liveHub } from "./live.js";
import { cursor, bodies } from "../shared/contract.js";
import type { Pool } from "pg";
import { rankings, submit, pendingOpener } from "./predictions.js";
import { groq, moderate, type Model } from "./ai.js";
import { reserveAttempt, saveMessage, recentChat } from "./chat.js";
import type { repository } from "./db.js";
import { pushService, type PushService } from "./push.js";
import {
  pushEndpointBody,
  pushSubscribeBody,
  supportedPushEndpoint,
} from "../shared/push.js";

import type { authentication } from "./auth.js";
import type { simulator } from "./simulator.js";

export function createApp(
  store: ReturnType<typeof repository>,
  auth?: ReturnType<typeof authentication>,
  demo?: ReturnType<typeof simulator>,
  db?: Pool,
  model: Model = groq(),
  push?: PushService,
) {
  const app = express();
  if (process.env.RENDER === "true" || process.env.TRUST_PROXY_HOPS === "1")
    app.set("trust proxy", 1);
  app.disable("x-powered-by");
  const server = createServer(app);
  const notifications = push ?? (db ? pushService(db) : undefined);
  if (notifications && demo) {
    const offPush = demo.subscribe((ball) => {
      if (ball.wicket) void notifications.notifyWicket("demo", ball);
    });
    server.once("close", offPush);
  }
  const sockets = liveHub(
    server,
    store,
    demo,
    db ? (id) => rankings(db, id) : undefined,
    db ? (id) => recentChat(db, id) : undefined,
    db ? (id) => recentRecaps(db, id) : undefined,
  );
  if (db && auth) {
    app.post(
      "/api/matches/:id/ask",
      auth.requireRole(),
      rateLimit({
        windowMs: 60000,
        limit: 15,
        store: sharedLimit(db, "ask"),
        keyGenerator: (_req, res) => res.locals.user.id,
        message: { error: "Too many questions. Please wait." },
      }),
      express.json({ limit: "4kb" }),
      async (req, res) => {
        const input = bodies.ask.safeParse(req.body);
        if (!input.success) {
          res
            .status(400)
            .json({ error: "Ask a question of 1–280 characters." });
          return;
        }
        const m = (await store.matches()).find((m) => m.id === req.params.id);
        if (!m) {
          res.status(404).json({ error: "Unknown match" });
          return;
        }
        res
          .set("X-Answer-Seq", String(m.lastSeq))
          .set("Cache-Control", "no-store")
          .json({ answer: await answer(db, m, input.data.question, model) });
      },
    );
    app.post(
      "/api/matches/:id/chat",
      auth.requireRole(),
      express.json({ limit: "4kb" }),
      async (req, res) => {
        const id = String(req.params.id);
        const input = bodies.chat.safeParse(req.body);
        if (!input.success) {
          res
            .status(400)
            .json({ error: "Enter a message of 1–400 characters." });
          return;
        }
        if (!(await store.matches()).some((m) => m.id === id)) {
          res.status(404).json({ error: "Unknown match" });
          return;
        }
        const user = res.locals.user;
        if (!(await reserveAttempt(db, user.id))) {
          res
            .status(429)
            .json({ error: "Five messages per ten seconds. Please wait." });
          return;
        }
        const { text } = input.data;
        const decision = await moderate(model, text).catch(() => null);
        if (decision === null) {
          res.status(503).json({
            error: "Moderation unavailable. Your message was not posted.",
          });
          return;
        }
        if (decision === "block") {
          res
            .status(422)
            .json({ error: "Please keep the conversation respectful." });
          return;
        }
        const message = await saveMessage(db, id, user, text);
        sockets.publish(id, { type: "chat", message });
        res.json({ message });
      },
    );
    const optional: express.RequestHandler = (req, res, next) =>
      req.get("authorization") ? auth.requireRole()(req, res, next) : next();
    if (notifications) {
      const pushLimit = rateLimit({
        windowMs: 60000,
        limit: 30,
        standardHeaders: false,
        legacyHeaders: false,
        keyGenerator: (_req, res) => String(res.locals.user?.id ?? "anonymous"),
        message: { error: "Too many notification requests. Please wait." },
      });
      app.get("/api/push/key", (_req, res) => {
        res
          .set("Cache-Control", "no-store")
          .json({ publicKey: notifications.publicKey });
      });
      app.post(
        "/api/push/subscribe",
        auth.requireRole(),
        pushLimit,
        express.json({ limit: "4kb" }),
        async (req, res) => {
          const input = pushSubscribeBody.safeParse(req.body);
          if (
            !input.success ||
            !supportedPushEndpoint(input.data.subscription.endpoint)
          ) {
            res.status(400).json({ error: "Invalid push subscription." });
            return;
          }
          const matchId = input.data.matchId ?? "demo";
          if (!(await store.matches()).some((m) => m.id === matchId)) {
            res.status(404).json({ error: "Unknown match" });
            return;
          }
          await notifications.subscribe(
            res.locals.user.id,
            input.data.subscription,
            matchId,
          );
          res.json({ ok: true });
        },
      );
      app.delete(
        "/api/push/subscribe",
        auth.requireRole(),
        pushLimit,
        express.json({ limit: "4kb" }),
        async (req, res) => {
          const input = pushEndpointBody.safeParse(req.body);
          if (!input.success) {
            res.status(400).json({ error: "Invalid push endpoint." });
            return;
          }
          await notifications.unsubscribe(
            res.locals.user.id,
            input.data.endpoint,
          );
          res.json({ ok: true });
        },
      );
    }
    app.get("/api/matches/:id/leaderboard", optional, async (req, res) => {
      const match = (await store.matches()).find((m) => m.id === req.params.id);
      if (!match) {
        res.status(404).json({ error: "Unknown match" });
        return;
      }
      if (res.locals.user) {
        const opener = await pendingOpener(db, match.id, res.locals.user.id);
        if (opener) res.set("X-Pending-Opener", JSON.stringify(opener));
      }
      res
        .set("Cache-Control", "private, no-store")
        .json(await rankings(db, match.id, res.locals.user?.id));
    });
    app.post(
      "/api/matches/:id/predictions",
      auth.requireRole("fan"),
      express.json({ limit: "2kb" }),
      async (req, res) => {
        const parsed = bodies.predictions.safeParse(req.body);
        if (!parsed.success) {
          res
            .status(400)
            .json({ error: "Choose an innings, over and valid bucket." });
          return;
        }
        const id = String(req.params.id);
        const result = await submit(
          db,
          id,
          res.locals.user.id,
          parsed.data,
          req.get("X-Game-No"),
        );
        res.status(result.status).json(result.body);
        if ("gameNo" in result.body)
          void sockets.publishLeaderboard(id, result.body.gameNo);
      },
    );
  }
  if (auth) app.use("/api/auth", auth.router);
  if (auth && demo)
    app.post(
      "/api/matches/:id/simulate",
      auth.requireRole("admin"),
      (req, res) => {
        if (req.params.id !== "demo") {
          res.status(404).json({ error: "Unknown match" });
          return;
        }
        demo.start();
        res.json({ status: "running" });
      },
    );
  app.get("/api/health", (_, res) => {
    const revision =
      process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.RENDER_GIT_COMMIT;
    if (revision && /^[a-f0-9]{40}$/.test(revision))
      res.set("X-Release-Revision", revision);
    res
      .set("X-Server-Time-Ms", String(Date.now()))
      .set("Cache-Control", "no-store")
      .json({ status: "ok" });
  });
  app.get("/api/matches", async (_, res) => {
    res.json(await store.matches());
  });
  app.get("/api/matches/:id/balls", async (req, res) => {
    const since = cursor.safeParse(req.query.since ?? "0");
    if (!since.success) {
      res.status(400).json({ error: "Invalid since" });
      return;
    }
    const match = (await store.matches()).find((m) => m.id === req.params.id);
    if (!match) {
      res.status(404).json({ error: "Unknown match" });
      return;
    }
    const end = match.lastSeq;
    let after = since.data;
    if (end - after <= 512) {
      res.json({ balls: await store.history(req.params.id, after, 512) });
      return;
    }
    // Bound memory and take a fixed upper sequence even as new balls arrive.
    async function* pages() {
      yield '{"balls":[';
      let comma = "";
      while (after < end && !res.destroyed) {
        const batch = await store.history(
          req.params.id,
          after,
          Math.min(512, end - after),
        );
        const next = batch.at(-1)?.seq;
        if (!next || next <= after) throw Error("Incomplete delivery history");
        yield comma + JSON.stringify(batch).slice(1, -1);
        comma = ",";
        after = next;
      }
      yield "]}";
    }
    res.type("json");
    await pipeline(pages(), res);
  });
  app.use("/api", (_, res) => {
    res.status(404).json({ error: "Unknown endpoint" });
  });
  const errorHandler: express.ErrorRequestHandler = (_err, _req, res, next) => {
    if (res.headersSent) return next(_err);
    if ([400, 413, 415].includes(_err.status)) {
      res.status(_err.status).json({ error: "Invalid request body" });
      return;
    }
    res.status(503).json({ error: "Match data unavailable" });
  };
  app.use(errorHandler);
  return { app, server, sockets };
}
