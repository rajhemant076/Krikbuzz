import express from "express";
import { createServer } from "node:http";
import { liveHub } from "./live.js";
import { cursor, bodies } from "../shared/contract.js";
import type { Pool } from "pg";
import { rankings, submit } from "./predictions.js";
import type { repository } from "./db.js";

import type { authentication } from "./auth.js";
import type { simulator } from "./simulator.js";

export function createApp(
  store: ReturnType<typeof repository>,
  auth?: ReturnType<typeof authentication>,
  demo?: ReturnType<typeof simulator>,
  db?: Pool,
) {
  const app = express();
  app.disable("x-powered-by");
  const server = createServer(app);
  const sockets = liveHub(
    server,
    store,
    demo,
    db ? (id) => rankings(db, id) : undefined,
  );
  if (db && auth) {
    const optional: express.RequestHandler = (req, res, next) =>
      req.get("authorization") ? auth.requireRole()(req, res, next) : next();
    app.get("/api/matches/:id/leaderboard", optional, async (req, res) => {
      const match = (await store.matches()).find((m) => m.id === req.params.id);
      if (!match) {
        res.status(404).json({ error: "Unknown match" });
        return;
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
    if (!(await store.matches()).some((m) => m.id === req.params.id)) {
      res.status(404).json({ error: "Unknown match" });
      return;
    }
    res.json({ balls: await store.history(req.params.id, since.data) });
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
