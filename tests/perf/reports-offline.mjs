/**
 * إثبات إن شاشة التقارير بتفتح أوفلاين وبتعرض أرقام من اللي على الجهاز.
 *
 * بيحاكي حالة مينا في الصورة (١٦ ديسمبر ٦:٥٣): الجهاز فيه الفواتير وبنودها، والسيرفر مقفول،
 * ومفيش نسخة بنود (مرايا) خالص. قبل الإصلاح الشاشة كانت بتطلع «الصفحة دي محتاجة نت».
 */
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";
import { writeFileSync } from "node:fs";

const PORT = 8792;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "00000000-0000-4000-8000-000000000001";
const day = (i) => new Date(Date.UTC(2026, 11, 1) + i * 3600_000).toISOString();
const invoices = Array.from({ length: 400 }, (_, i) => ({
  id: `i${i}`, invoice_type: i % 5 === 0 ? "purchase" : "credit_sale", party_id: `c${i % 12}`, party_name: `عميل ${i % 12}`,
  subtotal: 1000 + i, discount: 0, total: 1000 + i, paid_amount: 0, created_at: day(i), notes: null, stock_applied: true,
}));
const items = Array.from({ length: 2400 }, (_, i) => ({
  id: `it${i}`, invoice_id: `i${i % 400}`, product_id: `p${i % 20}`, product_name: `صنف ${i % 20}`,
  unit: "قطعة", qty: 1 + (i % 5), price: 50 + (i % 40), total: 50 + (i % 40), unit_cost: 40, unit_factor: 1, discount: 0,
}));
const now = Date.now();
const snap = {
  invoices: { data: invoices, savedAt: now },
  invoice_items: { data: items, savedAt: now },
  settings: { data: { store_name: "المندوب", currency: "EGP" }, savedAt: now },
  customers: { data: Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, name: `عميل ${i}`, kind: "customer", opening_balance: 0 })), savedAt: now },
  products: { data: Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, name: `صنف ${i}`, cost_price: 40, sale_price: 60, qty: 100, unit: "قطعة" })), savedAt: now },
  payments: { data: [], savedAt: now },
  expenses: { data: [], savedAt: now },
  party_aging: { data: { rows: [], unavailable: false }, savedAt: now },
};

const wrangler = spawn("npx", ["wrangler", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1"], { cwd: ".output", stdio: "ignore" });
const ready = async () => {
  for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/reports`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); }
  return false;
};
try {
  if (!(await ready())) throw new Error("wrangler dev did not come up");
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const seed = await browser.newPage();
  await seed.goto(`${BASE}/reports`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await seed.evaluate(async (snapshot, uid, company) => {
    localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
    localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
    const prefix = `ocache-v2:u:${uid}:${company}|`;
    await new Promise((resolve) => {
      const req = indexedDB.open("mandoob-offline", 2);
      req.onupgradeneeded = () => { const db = req.result; for (const s of ["snapshots", "entries", "meta"]) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); };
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
  }, snap, UID, "c-perf");
  await seed.close();

  const page = await browser.newPage();
  await page.setViewport({ width: 412, height: 900 });
  await page.setRequestInterception(true);
  page.on("request", (req) => (req.url().startsWith(BASE) ? req.continue() : req.abort()));
  page.on("console", (m) => { const t = m.text(); if (t.includes("DBG")) console.log(t); });
  await page.evaluateOnNewDocument((uid, company) => {
    localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
    localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
  }, UID, "c-perf");
  await page.goto(`${BASE}/reports`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise((r) => setTimeout(r, 12000));
  const dbg = await page.evaluate(async () => {
    const out = { dbs: [], keys: [] };
    const dbs = await indexedDB.databases();
    out.dbs = dbs.map((d) => `${d.name}@${d.version}`);
    for (const d of dbs) {
      const db = await new Promise((r) => { const q = indexedDB.open(d.name); q.onsuccess = () => r(q.result); q.onerror = () => r(null); });
      if (!db) continue;
      for (const store of Array.from(db.objectStoreNames)) {
        const keys = await new Promise((r) => { const tx = db.transaction(store, "readonly"); const q = tx.objectStore(store).getAllKeys(); q.onsuccess = () => r(q.result); q.onerror = () => r([]); });
        out.keys.push(`${d.name}/${store}: ${JSON.stringify(keys.slice(0, 6))} (${keys.length})`);
      }
      db.close();
    }
    return out;
  });
  console.log("DBGIDB", JSON.stringify(dbg, null, 1));
  const text = await page.evaluate(() => document.body.innerText);
  const needsNet = /محتاجة نت|NeedsConnection|محاجة نت/.test(text);
  await page.screenshot({ path: "/downloads/reports-offline-after.png", fullPage: true });
  writeFileSync("/tmp/reports-offline-text.txt", text);
  console.log("MONEY", JSON.stringify(text.split("\n").filter((l) => /[0-9]{3,}/.test(l)).slice(0, 12)));
  console.log(JSON.stringify({ needsNet, text: text.slice(0, 600) }, null, 1));
  await browser.close();
} finally { wrangler.kill("SIGTERM"); }
