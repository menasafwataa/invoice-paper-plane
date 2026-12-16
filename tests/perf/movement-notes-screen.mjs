/**
 * سطور التفسير في حركة الصنف: رصيد بالسالب + رصيد افتتاحي سالب (حركة قبل أول سطر مسجل).
 * صنف رصيده −5، وعليه فاتورة شراء +10 ⇒ الافتتاحي −15. المفروض السطرين يظهروا بالكلام.
 */
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const PORT = 8805;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "00000000-0000-4000-8000-000000000005";
const COMPANY = "c-perf";
const now = Date.now();
const product = { id: "p1", name: "استربس اطياب", code: null, unit: "قطعة", unit2_name: null, unit2_factor: null, unit2_price: null, cost_price: 10, sale_price: 100, qty: -5, min_qty: 0, category_id: null, stopped_at: null, created_at: new Date(now).toISOString() };
const buy = { id: "inv1", number: 10666, invoice_type: "purchase", party_name: "مورد", created_at: "2026-12-10T10:00:00.000Z", stock_applied: true, invoice_items: [{ id: "it1", invoice_id: "inv1", product_id: "p1", product_name: "استربس اطياب", unit: "قطعة", qty: 10, price: 158, total: 1580, unit_factor: 1, discount: 0 }] };
const snap = {
  products: { data: [product], savedAt: now },
  settings: { data: { store_name: "المندوب", currency: "EGP" }, savedAt: now },
  team: { data: { me: { role: "owner" } }, savedAt: now },
  warehouses: { data: [], savedAt: now },
  stock_transfers: { data: [], savedAt: now },
  stock_movements: { data: [], savedAt: now },
  invoices: { data: [buy], savedAt: now },
  invoice_items: { data: buy.invoice_items, savedAt: now },
};
const wrangler = spawn("npx", ["wrangler", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1", "--compatibility-date", "2026-12-01"], { cwd: ".output", stdio: "ignore" });
const ready = async () => { for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/product-movement`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); } return false; };
try {
  if (!(await ready())) throw new Error("wrangler dev did not come up");
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const seed = await browser.newPage();
  await seed.goto(`${BASE}/product-movement`, { waitUntil: "domcontentloaded", timeout: 60000 });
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
  await page.setViewport({ width: 412, height: 1100 });
  await page.setRequestInterception(true);
  page.on("request", (req) => (req.url().startsWith(BASE) ? req.continue() : req.abort()));
  await page.evaluateOnNewDocument((uid, company) => {
    Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true });
    localStorage.setItem("onboarding-done", "1");
    localStorage.setItem(`account-ask-never:${uid}`, "1");
    localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
    localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
  }, UID, COMPANY);
  await page.goto(`${BASE}/product-movement?id=p1`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise((r) => setTimeout(r, 10000));
  await page.mouse.click(403, 324);
  await new Promise((r) => setTimeout(r, 600));
  const text = await page.evaluate(() => document.body.innerText);
  await page.screenshot({ path: "/downloads/movement-notes.png", fullPage: false });
  console.log(JSON.stringify({
    negative: text.includes("الرصيد بالسالب"),
    opening: text.includes("قبل أول سطر مسجل"),
    lines: text.split("\n").filter((l) => l.includes("بالسالب") || l.includes("قبل أول سطر")).slice(0, 4),
  }, null, 1));
  await browser.close();
} finally { wrangler.kill("SIGTERM"); }
