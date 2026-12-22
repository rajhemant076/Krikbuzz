import express from "express";
import { createServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { cursor } from "../shared/contract.js";
import type { repository } from "./db.js";

export function createApp(store: ReturnType<typeof repository>) {
  const app = express();
  app.disable("x-powered-by");
  const server = createServer(app);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 });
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
        store
          .history(id, since.data)
          .then((rows) => {
            for (const ball of rows)
              if (ws.readyState === WebSocket.OPEN)
                ws.send(JSON.stringify(ball));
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
