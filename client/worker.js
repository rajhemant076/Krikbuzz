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
