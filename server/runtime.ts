import express from "express";
import { archive } from "./archive.js";
import { groq } from "./ai.js";
import { recapWorker } from "./recap.js";
import { commentaryWorker } from "./commentary.js";
import { authentication } from "./auth.js";
import { simulator } from "./simulator.js";
import { createApp } from "./app.js";
import { database, migrate, repository } from "./db.js";
import { pushService } from "./push.js";

const pool = database();
pool.on("error", (err) =>
  console.error("Database connection lost", err.message),
);
await migrate(pool);
const demo = simulator(pool);
const model = groq();
const { app, server, sockets } = createApp(
  repository(pool),
  authentication(pool),
  demo,
  pool,
  model,
  pushService(pool),
);
const worker = commentaryWorker(pool, model, sockets.publish);
const recaps = recapWorker(
  pool,
  process.env.GROQ_API_KEY ? model : undefined,
  sockets.publish,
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
let maintenance: NodeJS.Timeout | undefined;
let stopping = false;
async function compact() {
  let delay = 60000;
  try {
    if (await archive(pool)) delay = 10000;
  } catch (error) {
    console.error(
      "Archive deferred",
      error instanceof Error ? error.message : "unknown",
    );
  }
  if (!stopping) maintenance = setTimeout(compact, delay);
}
server.listen(port, host, () => {
  if (process.env.ARCHIVE_ENABLED === "true")
    maintenance = setTimeout(compact, 60000);
  demo.start();
  recaps.run();
  if (process.env.GROQ_API_KEY) worker.run();
  console.log("Krikbuzz listening on http://" + host + ":" + port);
});
function shutdown() {
  stopping = true;
  clearTimeout(maintenance);
  for (const socket of sockets.clients) socket.terminate();
  server.close(() => {
    void Promise.all([demo.stop(), worker.stop(), recaps.stop()]).then(() =>
      pool.end(),
    );
  });
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
