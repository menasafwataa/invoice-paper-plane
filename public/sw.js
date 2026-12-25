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
const VERSION = "mandoub-1798177704023";
/**
 * كاش لكل بناء: `runtime-mandoub-v2-<build>` (٢٠ ديسمبر ٢٠٢٦).
 *
 * كان كاش واحد باسم ثابت، والبناء الجديد بيتكتب فوق القديم. لو التطبيق اتقفل أو النت قطع في نص
 * التنزيل، بيبقى عندك shell جديد وملفات ناقصة — وده اللي بيفسّر أعراض «كود قديم شغال» وأخطاء
 * زي #310. بقى: البناء الجديد بيتنزّل **كامل** في كاش لوحده، وبيتعلن عنه (`COMPLETE`) بس لما
 * ينزل كله، والقديم بيتشال بعده. مفيش لحظة فيها خليط.
 */
const RUNTIME = `runtime-${VERSION}`;
/** علامة إن الكاش ده اتنزّل كامل. الكاش من غير العلامة مش بيتخدم. */
const COMPLETE = "/complete";
/** الكاش اللي بيتخدم دلوقتي؛ بيتحدد من الأقراص أول مرة. */
let activeName = null;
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
  event.waitUntil(precacheShell(typeof event.data.build === "string" ? event.data.build : undefined));
});

/** أحدث كاش بناء **مكتمل**، والكاش القديم لو مفيش ولا واحد مكتمل. */
async function activeCache() {
  if (activeName) return caches.open(activeName);
  const names = (await caches.keys()).filter((k) => k.startsWith(RUNTIME));
  for (const name of names) {
    const cache = await caches.open(name);
    if (await cache.match(COMPLETE)) {
      activeName = name;
      return cache;
    }
  }
  activeName = RUNTIME;
  return caches.open(activeName);
}

/**
 * Saves the page and every build file it references.
 *
 * The page is fetched with the phone's own session, so a signed-in rep gets the shell the app would
 * actually render. One file failing must not fail the install: half a shell still beats none.
 */
async function precacheShell(build) {
  const name = build ? `${RUNTIME}-${build}` : RUNTIME;
  const cache = await caches.open(name);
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

  // كل الـchunks مش الـentry بس: الصفحة الأولى بتذكر ملف واحد، والباقي بيتحمّل عند أول زيارة —
  // فالشاشة اللي ما اتزارتش تفضل ناقصة أوفلاين (٧١ من ١٧٥ في قياس ١٨ ديسمبر). بنقرا الـentry نفسه
  // ونجيب منه أسماء كل الـchunks اللي بيعملها الـbundler، ونخزنهم مع بعض.
  const entry = [...urls].find((u) => /\/assets\/index-[\w.-]+\.js$/.test(u));
  if (entry) {
    try {
      const res = await fetch(entry, { cache: "reload", credentials: "same-origin" });
      if (res.ok) {
        const code = await res.clone().text();
        for (const m of code.matchAll(/assets\/([\w.-]+\.js)/g)) urls.add(`/assets/${m[1]}`);
        for (const m of code.matchAll(/\.\/([\w.-]+\.js)/g)) urls.add(`/assets/${m[1]}`);
        await cache.put(entry, res);
      }
    } catch {
      // من غير قايمة الـchunks البرنامج بيرجع للسلوك القديم: الشاشة تتخزن عند أول زيارة.
    }
  }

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

  // الـentry بيعمل import لملفات تانية بشكل غير مباشر (jspdf، html2canvas، ملفات اللغات): بنقرا
  // الـchunks اللي نزلت فعلًا من الكاش ونلمّ اللي بتشاور عليه، لحد ما مفيش جديد (٣ موجات بالكتير).
  const scanned = new Set([entry]);
  let failed = 0;
  for (let wave = 0; wave < 3; wave++) {
    const fresh = [];
    for (const url of [...urls]) {
      if (!url.endsWith(".js") || scanned.has(url)) continue;
      scanned.add(url);
      const res = await cache.match(url);
      if (!res) continue;
      const code = await res.clone().text();
      for (const m of code.matchAll(/assets\/([\w.-]+\.js)/g)) fresh.push(`/assets/${m[1]}`);
      for (const m of code.matchAll(/\.\/([\w.-]+\.js)/g)) fresh.push(`/assets/${m[1]}`);
    }
    const next = fresh.filter((u) => !urls.has(u));
    if (!next.length) break;
    for (const u of next) urls.add(u);
    await Promise.all(
      next.map(async (url) => {
        try {
          const res = await fetch(url, { cache: "reload", credentials: "same-origin" });
          if (res.ok) await cache.put(url, res);
        } catch {
          // ملف من البناء الجديد ما نزلش: البناء ده مش كامل، ومش بيتعلن عنه.
          failed++;
        }
      }),
    );
  }

  // ملف ناقص = بناء ناقص. البناء القديم بيفضل هو اللي بيتخدم، والمحاولة بتتكرر في الفتح الجاي.
  // أهم ملف هو اللي الصفحة بتفتح بيه: من غيره الصفحة المحفوظة بتفتح على ملف مش موجود.
  if (!entry || !(await cache.match(entry))) failed++;
  if (failed > 0) {
    await caches.delete(name);
    return;
  }

  // الكاش بيكبر مع كل نشر (٢٫٣ ميجا في النشر، و١٧٫٥ ميجا بعد أسبوع في القياس): امسح ملفات
  // /assets/ اللي مش من البناء الحالي. محدود على /assets/ — الصفحة المحفوظة (SHELL_KEY) وتحميلات
  // المستخدم ما بتتمسحش.
  try {
    const keep = new Set(urls);
    for (const req of await cache.keys()) {
      const path = new URL(req.url).pathname;
      if (path.startsWith("/assets/") && !keep.has(path)) await cache.delete(req);
    }
  } catch {
    // فشل التنظيف ما يمنعش التركيب.
  }
  // البناء ده كامل: بيتعلن عنه، وبعدها بس بيتمسح اللي قبله.
  try {
    await cache.put(COMPLETE, new Response(build || "1"));
  } catch {
    return;
  }
  activeName = name;
  try {
    for (const other of await caches.keys()) {
      if (other.startsWith(RUNTIME) && other !== name) await caches.delete(other);
    }
  } catch {
    // كاش قديم فاضل: مش بيخدم (من غير علامة) وبيتشال في الفرصة الجاية.
  }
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
  const cache = cacheName === RUNTIME ? await activeCache() : await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") cache.put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(req) {
  const cache = await activeCache();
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
  const cache = await activeCache();
  const cached = await cache.match(req);

  // مفيش نسخة محفوظة: الشبكة هي الطريق الوحيد.
  if (!cached) {
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      // Any app page can boot the client router, which renders the requested URL.
      const shell = await cache.match(SHELL_KEY);
      return shell || Response.error();
    }
  }

  // فيه نسخة محفوظة: الشبكة بتاخد ٢٫٥ ثانية بالكتير، وبعدها المحفوظ بيرد فورًا — الفتح على شبكة
  // بطيئة ما يعلّقش الشاشة. الشبكة لو رجعت بعد كده بتحدّث الكاش.
  const network = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => null);
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 2500));
  const winner = await Promise.race([network, timeout]);
  return winner || cached;
}
