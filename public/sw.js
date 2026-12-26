/* Service worker: keeps the scanner startable with no signal.
   - Precaches the scanner shell, the start page and an offline page.
   - Caches the built app files (they are fingerprinted, so cache-first is safe).
   - NEVER caches API responses or any logged-in page: personal data lives only in the app's own storage.
   Bump VERSION when this file changes. */
const VERSION = "v1";
const STATIC = `static-${VERSION}`;
const PAGES = `pages-${VERSION}`;
const SHELL = ["/open", "/scanner", "/offline.html"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const pages = await caches.open(PAGES);
      const statics = await caches.open(STATIC);
      for (const url of SHELL) {
        try {
          const res = await fetch(url, { cache: "reload" });
          if (!res.ok) continue;
          await pages.put(url, res.clone());
          if ((res.headers.get("content-type") || "").includes("text/html")) {
            // also fetch the scripts and styles this page needs, so it works on the very first offline start
            const html = await res.text();
            const assets = new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || []);
            await Promise.all(
              [...assets].map(async (a) => {
                try {
                  const r = await fetch(a);
                  if (r.ok) await statics.put(a, r);
                } catch (e) { /* skip */ }
              }),
            );
          }
        } catch (e) { /* skip: installing must not fail because one file did */ }
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC, PAGES]);
      for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

async function cacheFirst(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) (await caches.open(STATIC)).put(req, res.clone());
  return res;
}

async function networkFirst(req, key) {
  try {
    const res = await Promise.race([
      fetch(req),
      new Promise((_, reject) => setTimeout(() => reject(new Error("slow")), 4000)),
    ]);
    if (res.ok) (await caches.open(PAGES)).put(key, res.clone());
    return res;
  } catch (e) {
    const cached = await caches.match(key);
    if (cached) return cached;
    return (await caches.match("/offline.html")) || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // never cache data

  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(req));
    return;
  }
  if (req.mode === "navigate") {
    if (url.pathname === "/scanner" || url.pathname === "/open") {
      event.respondWith(networkFirst(req, url.pathname));
      return;
    }
    // every other page needs the network (and a login); offline, point people to the scanner
    event.respondWith(fetch(req).catch(async () => (await caches.match("/offline.html")) || Response.error()));
  }
});
