/** شاشة العملاء: قايمة مش منزّلة + عميل في الطابور ⇒ الصف ظاهر والحالة «لسه بتنزّل» (البناء الجديد). */
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const PORT = 8821;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "00000000-0000-4000-8000-000000000041";
const COMPANY = "c-empty-list";
const now = Date.now();

const base = {
  settings: { data: { store_name: "المندوب", currency: "EGP" }, savedAt: now },
  team: { data: { me: { role: "owner" } }, savedAt: now },
};
const queuedParty = [
  {
    qid: "q-party-1",
    clientId: "p-new-1",
    createdAt: now,
    attempts: 0,
    op: "party",
    args: { kind: "customers", id: null, payload: { name: "عميل اختبار البناء الجديد", phone: "01000000000" } },
  },
];

const wrangler = spawn(
  "npx",
  ["wrangler", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1", "--compatibility-date", "2026-12-01"],
  { cwd: ".output", stdio: "ignore" },
);
const ready = async () => {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${BASE}/parties?kind=customers`);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};

const seedInto = (page, snap, writes) =>
  page.evaluate(
    async (snapshot, queue, uid, company) => {
      localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
      localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
      localStorage.setItem(`owrites-v1:${uid}`, JSON.stringify(queue));
      // تنزيل سابق خلّف خطوة ما نزلتش: الجهاز لسه بينزّل (ده اللي بيشغّل «لسه بتنزّل»).
      localStorage.setItem(`mandoob-warm-left:v2:${uid}`, "1");
      const prefix = `ocache-v2:u:${uid}:${company}|`;
      await new Promise((resolve) => {
        const req = indexedDB.open("mandoob-offline", 2);
        req.onupgradeneeded = () => {
          const db = req.result;
          for (const s of ["snapshots", "entries", "meta"]) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction("entries", "readwrite");
          const store = tx.objectStore("entries");
          for (const [k, v] of Object.entries(snapshot)) store.put({ data: v.data, savedAt: v.savedAt }, prefix + k);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        };
        req.onerror = () => resolve();
      });
    },
    snap,
    writes,
    UID,
    COMPANY,
  );

try {
  if (!(await ready())) throw new Error("no wrangler");
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/google-chrome",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  const CASES = [
    ["empty-queued", base, queuedParty, "/downloads/parties-empty-queued.png"],
    ["empty-downloading", base, [], "/downloads/parties-empty-downloading.png"],
    ["list-present", { ...base, customers: { data: [{ id: "c1", name: "عميل موجود", phone: "0111", opening_balance: 0 }], savedAt: now } }, [], "/downloads/parties-list-present.png"],
  ];
  for (const [label, snap, writes, shot] of CASES) {
    const seed = await browser.newPage();
    await seed.goto(`${BASE}/parties?kind=customers`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await seed.evaluate(() => new Promise((r) => {
      const req = indexedDB.deleteDatabase("mandoob-offline");
      req.onsuccess = () => r();
      req.onerror = () => r();
      req.onblocked = () => r();
    }));
    await seed.goto(`${BASE}/parties?kind=customers`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await seedInto(seed, snap, writes);
    await seed.close();

    const page = await browser.newPage();
    await page.setViewport({ width: 412, height: 1000 });
    await page.setRequestInterception(true);
    page.on("request", (req) => (req.url().startsWith(BASE) ? req.continue() : req.abort()));
    await page.evaluateOnNewDocument(
      (uid, company) => {
        Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true });
        localStorage.setItem("onboarding-done", "1");
        localStorage.setItem(`account-ask-never:${uid}`, "1");
        localStorage.setItem(`anon-prompt-v1:${uid}`, "1");
        localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
        localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
        localStorage.setItem(`mandoob-warm-left:v2:${uid}`, "1");
      },
      UID,
      COMPANY,
    );
    await page.goto(`${BASE}/parties?kind=customers`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await new Promise((r) => setTimeout(r, 6000));
    const text = await page.evaluate(() => document.body.innerText);
    await page.screenshot({ path: shot, fullPage: true });
    const flat = text.replace(/\n+/g, " | ");
    console.log(`\n=== ${label}`);
    console.log(flat.slice(0, 700));
    console.log(`--- checks: queued=${flat.includes("عميل اختبار البناء الجديد")} downloading=${flat.includes("لسه بتنزّل")} emptyCta=${flat.includes("أضف أول عميل")} zeroOfZero=${flat.includes("معروض 0 من 0")}`);
    await page.close();
  }
  await browser.close();
} finally {
  wrangler.kill("SIGKILL");
}
