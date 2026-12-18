/** شاشة «فحص الأرصدة» أوفلاين: مشاكل مصنّفة من بيانات الجهاز. */
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";
import { writeFileSync } from "node:fs";

const PORT = 8807;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "00000000-0000-4000-8000-000000000006";
const COMPANY = "c-perf";
const now = Date.now();
const product = (id, name, qty) => ({ id, name, code: null, unit: "قطعة", unit2_name: null, unit2_factor: null, unit2_price: null, cost_price: 10, sale_price: 20, qty, min_qty: 0, category_id: null, stopped_at: null, created_at: new Date(now).toISOString() });
const products = [product("p1", "استربس اطياب", 7), product("p2", "صنف بالسالب", -5), product("p3", "رصيد بلا حركة", 12)];
const mk = (id, number, type, total, at, lines, party = "عميل أ") => ({ id, number, invoice_type: type, party_name: party, created_at: at, total, discount: 0, extra_total: 0, stock_applied: true, invoice_items: lines });
const invoices = [
  mk("i1", 10666, "purchase", 100, "2026-12-10T10:00:00.000Z", [{ id: "l1", invoice_id: "i1", product_id: "p1", product_name: "استربس اطياب", unit: "قطعة", qty: 10, price: 10, total: 100, unit_factor: 1, discount: 0 }], "مورد"),
  mk("i2", 10686, "cash_sale", 500, "2026-12-14T12:00:00.000Z", [{ id: "l2", invoice_id: "i2", product_id: "p1", product_name: "استربس اطياب", unit: "قطعة", qty: 2, price: 100, total: 200, unit_factor: 1, discount: 0 }]),
  mk("i3", 10687, "cash_sale", 500, "2026-12-14T12:00:00.000Z", [{ id: "l3", invoice_id: "i3", product_id: "p1", product_name: "استربس اطياب", unit: "قطعة", qty: 2, price: 100, total: 200, unit_factor: 1, discount: 0 }]),
  mk("i4", 10700, "cash_sale", 300, "2026-12-15T12:00:00.000Z", []),
  mk("i5", 10701, "cash_sale", 300, "2026-12-16T12:00:00.000Z", [{ id: "l5", invoice_id: "i5", product_id: "p1", product_name: "استربس اطياب", unit: "قطعة", qty: 0, price: 0, total: 0, unit_factor: 1, discount: 0 }]),
];
const items = invoices.flatMap((i) => i.invoice_items);
const snap = {
  products: { data: products, savedAt: now },
  invoices: { data: invoices, savedAt: now },
  invoice_items: { data: items, savedAt: now },
  settings: { data: { store_name: "المندوب", currency: "EGP" }, savedAt: now },
  team: { data: { me: { role: "owner" } }, savedAt: now },
};
const wrangler = spawn("npx", ["wrangler", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1", "--compatibility-date", "2026-12-01"], { cwd: ".output", stdio: "ignore" });
const ready = async () => { for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/balance-audit`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); } return false; };
try {
  if (!(await ready())) throw new Error("wrangler dev did not come up");
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const seed = await browser.newPage();
  await seed.goto(`${BASE}/balance-audit`, { waitUntil: "domcontentloaded", timeout: 60000 });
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
  await page.setViewport({ width: 412, height: 1400 });
  await page.setRequestInterception(true);
  page.on("request", (req) => (req.url().startsWith(BASE) ? req.continue() : req.abort()));
  await page.evaluateOnNewDocument((uid, company) => {
    Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true });
    localStorage.setItem("onboarding-done", "1");
    localStorage.setItem(`account-ask-never:${uid}`, "1");
    localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
    localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
  }, UID, COMPANY);
  await page.goto(`${BASE}/balance-audit`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise((r) => setTimeout(r, 10000));
  const text = await page.evaluate(() => document.body.innerText);
  await page.screenshot({ path: "/downloads/balance-audit.png", fullPage: false });
  writeFileSync("/tmp/balance-audit.txt", text);
  console.log(JSON.stringify({ text: text.slice(0, 1400) }, null, 1));
  await browser.close();
} finally { wrangler.kill("SIGTERM"); }
