import express from "express";
import { createServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { cursor } from "../shared/contract.js";
import type { repository } from "./db.js";

import type { authentication } from "./auth.js";
import type { simulator } from "./simulator.js";
import type { Delivery } from "../shared/cricket.js";
export function createApp(
  store: ReturnType<typeof repository>,
  auth?: ReturnType<typeof authentication>,
  demo?: ReturnType<typeof simulator>,
) {
  const app = express();
  app.disable("x-powered-by");
  const server = createServer(app);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 });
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
    res.json({ status: "ok" });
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
      if (!(await store.matches()).some((m) => m.id === id))
        return reject("404 Not Found");
      sockets.handleUpgrade(req, socket, head, (ws) => {
        ws.on("error", () => ws.terminate());
        let cursor = since.data;
        let queued: Delivery[] | null = [];
        function send(ball: { seq: number }) {
          if (ws.readyState !== WebSocket.OPEN || ball.seq <= cursor) return;
          ws.send(JSON.stringify(ball));
          cursor = ball.seq;
        }
        const unsubscribe =
          id === "demo"
            ? demo?.subscribe((ball) => {
                if (queued) queued.push(ball);
                else send(ball);
              })
            : undefined;
        ws.once("close", () => unsubscribe?.());
        store
          .history(id, since.data)
          .then((rows) => {
            for (const ball of rows) send(ball);
            for (const ball of queued ?? []) send(ball);
            queued = null;
          })
          .catch(() => ws.close(1011, "History unavailable"));
      });
    } catch {
      reject("503 Service Unavailable");
    }
  });
  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients)
      if (ws.readyState === WebSocket.OPEN) ws.ping();
  }, 25000);
  heartbeat.unref();
  server.on("close", () => clearInterval(heartbeat));
  return { app, server, sockets };
}
