/*
 * المندوب — offline app shell.
 *
 * The shell is put on the phone at install, on purpose: the page and its build chunks are fetched
 * before the worker controls anything, so a worker that only caches what passes through it leaves
 * the first offline start with an empty cache and the browser's own "no connection" page. Screens
 * past the first one are still cached as they are used, because each route is its own hashed chunk.
 *
 * Supabase API and auth requests are never intercepted.
 */
const VERSION = "mandoub-v2";
const RUNTIME = `runtime-${VERSION}`;
const FONTS = `fonts-${VERSION}`;
/** Where the last shell we saved lives, so a missing page still has something to boot. */
const SHELL_KEY = "/";

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      await precacheShell();
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== RUNTIME && k !== FONTS).map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

/**
 * The app asks for this after a deploy: the build chunks are re-hashed on every publish, so the
 * shell saved at install points at files the new build no longer serves.
 */
self.addEventListener("message", (event) => {
  if (!event.data || event.data.type !== "precache") return;
  event.waitUntil(precacheShell());
});

/**
 * Saves the page and every build file it references.
 *
 * The page is fetched with the phone's own session, so a signed-in rep gets the shell the app would
 * actually render. One file failing must not fail the install: half a shell still beats none.
 */
async function precacheShell() {
  const cache = await caches.open(RUNTIME);
  let html;
  try {
    const res = await fetch(SHELL_KEY, { cache: "reload", credentials: "same-origin" });
    if (!res.ok) return;
    html = await res.clone().text();
    await cache.put(SHELL_KEY, res);
  } catch {
    return;
  }
  const urls = new Set();
  for (const match of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) urls.add(match[1]);
  await Promise.all(
    [...urls].map(async (url) => {
      try {
        const res = await fetch(url, { cache: "reload", credentials: "same-origin" });
        if (res.ok) await cache.put(url, res);
      } catch {
        // A chunk that does not come down now is cached the first time a screen uses it.
      }
    }),
  );
}

const isFont = (url) =>
  url.origin === "https://fonts.googleapis.com" || url.origin === "https://fonts.gstatic.com";

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Never touch the data API or auth.
  if (url.hostname.endsWith(".supabase.co")) return;

  if (isFont(url)) {
    event.respondWith(cacheFirst(req, FONTS));
    return;
  }
  if (url.origin !== self.location.origin) return;

  // The update check asks for the page itself to learn whether a new build is live. That answer has
  // to be the network's, never a copy saved here, and it is not worth keeping.
  if (url.searchParams.has("update")) return;

  if (req.mode === "navigate") {
    event.respondWith(networkFirstPage(req));
    return;
  }
  event.respondWith(staleWhileRevalidate(req));
});

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") cache.put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(RUNTIME);
  const hit = await cache.match(req);
  const fetched = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => undefined);
  return hit || (await fetched) || Response.error();
}

async function networkFirstPage(req) {
  const cache = await caches.open(RUNTIME);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    const cached = await cache.match(req);
    if (cached) return cached;
    // Any app page can boot the client router, which renders the requested URL.
    const shell = await cache.match(SHELL_KEY);
    return shell || Response.error();
  }
}
