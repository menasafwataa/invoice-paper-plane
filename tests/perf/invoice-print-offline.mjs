/** شاشة الفاتورة أوفلاين بدون بيانات أصناف: تنبيه للكاشير في الشاشة، والفاتورة نفسها سليمة. */
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const PORT = 8815;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "00000000-0000-4000-8000-000000000020";
const COMPANY = "c-perf";
const now = Date.now();
const inv = { id: "i1", number: 10686, invoice_type: "cash_sale", party_name: "عميل", created_at: "2026-12-14T12:00:00.000Z", subtotal: 500, discount: 0, extra_total: 0, total: 500, paid_amount: 500, stock_applied: true, invoice_items: [{ id: "l1", invoice_id: "i1", product_id: "p1", product_name: "استربس اطياب", unit: "قطعة", qty: 5, price: 100, total: 500, unit_factor: 1, unit_cost: 60, discount: 0 }] };
const snap = {
  invoices: { data: [inv], savedAt: now },
  invoice_items: { data: inv.invoice_items, savedAt: now },
  settings: { data: { store_name: "المندوب", currency: "EGP" }, savedAt: now },
  team: { data: { me: { role: "owner" } }, savedAt: now },
  customers: { data: [], savedAt: now },
  payments: { data: [], savedAt: now },
  // نسخة الفاتورة نفسها (ببنودها) زي ما الشاشة بتقراها أوفلاين.
  "invoice:i1": { data: inv, savedAt: now },
};
const wrangler = spawn("npx", ["wrangler", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1", "--compatibility-date", "2026-12-01"], { cwd: ".output", stdio: "ignore" });
const ready = async () => { for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/invoice/i1`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); } return false; };
try {
  if (!(await ready())) throw new Error("no wrangler");
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const seed = await browser.newPage();
  await seed.goto(`${BASE}/invoice/i1`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await seed.evaluate(async (snapshot, uid, company) => {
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
  await seed.close();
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
  await page.goto(`${BASE}/invoice/i1`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise((r) => setTimeout(r, 9000));
  const text = await page.evaluate(() => document.body.innerText);
  await page.screenshot({ path: "/downloads/invoice-offline-banner.png", fullPage: false });
  console.log(JSON.stringify({
    banner: text.includes("بيانات الأصناف لسه ما نزلتش"),
    lineName: text.includes("استربس اطياب"),
    lineMoney: /500/.test(text),
  }, null, 1));
  await browser.close();
} finally { wrangler.kill("SIGTERM"); }
