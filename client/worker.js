// The production build supplies an explicit list of public files.
const prefix = "krikbuzz-shell-";
const version = prefix + "__REVISION__";
const paths = new Set(__FILES__);
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(version)
      .then((cache) =>
        cache.addAll(
          [...paths].map((path) => new Request(path, { cache: "reload" })),
        ),
      ),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith(prefix) && name !== version)
          await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "" };
  }
  const title =
    typeof payload.title === "string" && payload.title
      ? payload.title
      : "Krikbuzz Live";
  const options = {
    body: typeof payload.body === "string" ? payload.body : "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: typeof payload.tag === "string" ? payload.tag : undefined,
    data: {
      url: typeof payload.url === "string" ? payload.url : "/",
      seq: typeof payload.seq === "number" ? payload.seq : undefined,
      gameNo: typeof payload.gameNo === "number" ? payload.gameNo : undefined,
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let url = "/";
  try {
    const requested = new URL(
      typeof event.notification.data?.url === "string"
        ? event.notification.data.url
        : "/",
      self.location.origin,
    );
    if (requested.origin === self.location.origin)
      url = requested.pathname + requested.search + requested.hash;
  } catch {
    /* Malformed notification targets fall back to the match centre. */
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        let current;
        try {
          current = new URL(client.url);
        } catch {
          continue;
        }
        if (current.origin !== self.location.origin) continue;
        await client.focus();
        const location = current.pathname + current.search + current.hash;
        if (location !== url && "navigate" in client)
          await client.navigate(url);
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (
    req.method !== "GET" ||
    url.origin !== self.location.origin ||
    req.headers.has("authorization")
  )
    return;
  const key =
    req.mode === "navigate" && url.pathname === "/"
      ? "/index.html"
      : url.pathname;
  if (!paths.has(key)) return;
  event.respondWith(
    caches
      .open(version)
      .then(async (cache) => (await cache.match(key)) ?? fetch(req)),
  );
});
