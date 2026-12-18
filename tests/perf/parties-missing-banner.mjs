/** شاشة الحسابات والطلبية: قايمة العملاء مش على الجهاز → سطر واضح، مش أصفار. */
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const PORT = 8819;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "00000000-0000-4000-8000-000000000021";
const COMPANY = "c-parties";
const now = Date.now();
const base = {
  settings: { data: { store_name: "المندوب", currency: "EGP" }, savedAt: now },
  team: { data: { me: { role: "owner" } }, savedAt: now },
};
const withParties = {
  ...base,
  customers: { data: [{ id: "c1", name: "عميل تجريبي 90001", phone: "01000000000", opening_balance: 500 }], savedAt: now },
  suppliers: { data: [{ id: "s1", name: "مورد تجريبي 90002", phone: "01111111111", opening_balance: 0 }], savedAt: now },
};
const wrangler = spawn("npx", ["wrangler", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1", "--compatibility-date", "2026-12-01"], { cwd: ".output", stdio: "ignore" });
const ready = async () => { for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/accounts`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); } return false; };
const seedInto = (page, snap) => page.evaluate(async (snapshot, uid, company) => {
  localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
  localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
  const prefix = `ocache-v2:u:${uid}:${company}|`;
  await new Promise((resolve) => {
    const req = indexedDB.open("mandoob-offline", 2);
    req.onupgradeneeded = () => { const db = req.result; for (const s of ["snapshots", "entries", "meta"]) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); };
    req.onsuccess = () => { const db = req.result; const tx = db.transaction("entries", "readwrite"); const store = tx.objectStore("entries"); for (const [k, v] of Object.entries(snapshot)) store.put({ data: v.data, savedAt: v.savedAt }, prefix + k); tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); };
    req.onerror = () => resolve();
  });
}, snap, UID, COMPANY);

try {
  if (!(await ready())) throw new Error("no wrangler");
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const out = {};
  const badShape = {
    ...withParties,
    // الشكل القديم/الغريب اللي كان بيوقّع الشاشة: مصفوفة صفوف على المستوى الأعلى بدل {rows, withOpening}
    party_balances: { data: [{ party_type: "customer", party_id: "c1", balance: 500 }, { party_type: "customer", balance: 20 }, "x"], savedAt: now },
  };
  const CASES = [["missing", base, [["accounts", "/downloads/accounts-parties-missing.png"], ["new-order", "/downloads/neworder-parties-missing.png"]]], ["with", withParties, [["accounts", "/downloads/accounts-parties-with.png"]]], ["badshape", badShape, [["accounts", "/downloads/accounts-badshape.png"]]]];
  for (const [label, snap, shots] of CASES.filter((c) => !process.argv[2] || c[0] === process.argv[2])) {
    const seed = await browser.newPage();
    await seed.goto(`${BASE}/accounts`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await seed.evaluate(() => new Promise((r) => { const req = indexedDB.deleteDatabase("mandoob-offline"); req.onsuccess = () => r(); req.onerror = () => r(); req.onblocked = () => r(); }));
    await seed.goto(`${BASE}/accounts`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await seedInto(seed, snap);
    await seed.close();
    for (const [route, path] of shots) {
      const page = await browser.newPage();
      await page.setViewport({ width: 412, height: 1000 });
      await page.setRequestInterception(true);
      page.on("request", (req) => (req.url().startsWith(BASE) ? req.continue() : req.abort()));
      await page.evaluateOnNewDocument((uid, company) => {
        Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true });
        localStorage.setItem("onboarding-done", "1");
        localStorage.setItem(`account-ask-never:${uid}`, "1");
        localStorage.setItem(`anon-prompt-v1:${uid}`, "1");
        localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
        localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
      }, UID, COMPANY);
      await page.goto(`${BASE}/${route}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await new Promise((r) => setTimeout(r, 7000));
      const text = await page.evaluate(() => document.body.innerText);
      out[`${label}:${route}`] = {
        banner: text.includes("لسه ما نزلتش على الجهاز"),
        line: (text.split("\n").find((l) => l.includes("لسه ما نزلتش")) ?? "").trim(),
        hasZero: /\b0\b/.test(text),
        crashed: text.includes("تعذر تحميل الصفحة"),
      };
      await page.screenshot({ path, fullPage: false });
      await page.close();
    }
  }
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
} finally { wrangler.kill("SIGTERM"); }
