import cluster from "node:cluster";
if (process.env.HUB_WORKERS === "2" && cluster.isPrimary) {
  if (!process.env.REDIS_URL) throw Error("Set REDIS_URL for dual hubs");
  let stopping = false;
  cluster.schedulingPolicy = cluster.SCHED_RR;
  cluster.fork();
  cluster.fork();
  cluster.on("exit", () => {
    if (!stopping)
      setTimeout(() => {
        if (!stopping) cluster.fork();
      }, 1000);
  });
  function shutdown() {
    stopping = true;
    for (const worker of Object.values(cluster.workers ?? {}))
      worker?.kill("SIGTERM");
  }
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
} else await import("./runtime.js");
