import express from "express";
import { authentication } from "./auth.js";
import { simulator } from "./simulator.js";
import { createApp } from "./app.js";
import { database, migrate, repository } from "./db.js";

const pool = database();
pool.on("error", (err) =>
  console.error("Database connection lost", err.message),
);
await migrate(pool);
const demo = simulator(pool);
const { app, server, sockets } = createApp(
  repository(pool),
  authentication(pool),
  demo,
  pool,
);
if (process.argv[1].endsWith(".ts")) {
  const { createServer } = await import("vite");
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false },
  });
  app.use(vite.middlewares);
} else app.use(express.static("dist/public"));
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
server.listen(port, host, () => {
  demo.start();
  console.log("Krikbuzz listening on http://" + host + ":" + port);
});
function shutdown() {
  for (const socket of sockets.clients) socket.terminate();
  server.close(() => {
    void demo.stop().then(() => pool.end());
  });
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
