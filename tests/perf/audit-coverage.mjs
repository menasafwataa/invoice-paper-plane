/** فحص الأرصدة والبنود مش منزّلة: يقول «الفحص ناقص»، ما يخترعش مشاكل. */
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const PORT = 8827;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "00000000-0000-4000-8000-000000000027";
const COMPANY = "c-audit";
const now = Date.now();
const iso = new Date(now).toISOString();
const product = { id: "p1", name: "اطياب استربس ١ كيلو", code: null, unit: "قطعة", unit2_name: null, unit2_factor: null, unit2_price: null, cost_price: 158, sale_price: 166, qty: 10, min_qty: 0, category_id: null, stopped_at: null, created_at: iso };
const invoice = { id: "i1", number: "140001", invoice_type: "sale", party_id: "c1", party_name: "عميل تجريبي 90001", total: 0, paid_amount: 0, discount: 0, extra_total: 0, created_at: iso, invoice_items: [] };
const base = {
  settings: { data: { store_name: "المندوب", currency: "EGP" }, savedAt: now },
  team: { data: { me: { role: "owner" } }, savedAt: now },
  products: { data: [product], savedAt: now },
  invoices: { data: [invoice, { ...invoice, id: "i2", number: "140002", total: 0 }], savedAt: now },
  customers: { data: [{ id: "c1", name: "عميل تجريبي 90001", phone: null, opening_balance: 0 }], savedAt: now },
  suppliers: { data: [], savedAt: now },
};
const wrangler = spawn("npx", ["wrangler", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1", "--compatibility-date", "2026-12-01"], { cwd: ".output", stdio: "ignore" });
const ready = async () => { for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/balance-audit`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); } return false; };
try {
  if (!(await ready())) throw new Error("no wrangler");
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const seed = await browser.newPage();
  await seed.goto(`${BASE}/balance-audit`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await seed.evaluate(async (snap, uid, company) => {
    localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
    localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
    const prefix = `ocache-v2:u:${uid}:${company}|`;
    await new Promise((resolve) => {
      const req = indexedDB.open("mandoob-offline", 2);
      req.onupgradeneeded = () => { const db = req.result; for (const s of ["snapshots", "entries", "meta"]) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); };
      req.onsuccess = () => { const db = req.result; const tx = db.transaction("entries", "readwrite"); const store = tx.objectStore("entries"); for (const [k, v] of Object.entries(snap)) store.put({ data: v.data, savedAt: v.savedAt }, prefix + k); tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); };
      req.onerror = () => resolve();
    });
  }, base, UID, COMPANY);
  await seed.close();
  const page = await browser.newPage();
  await page.setViewport({ width: 412, height: 1100 });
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
  await page.goto(`${BASE}/balance-audit`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise((r) => setTimeout(r, 8000));
  const text = await page.evaluate(() => document.body.innerText);
  await page.screenshot({ path: "/downloads/audit-incomplete.png", fullPage: false });
  console.log(JSON.stringify({
    incompleteCard: text.includes("الفحص مش كامل"),
    skippedLine: (text.split("\n").find((l) => l.includes("الفحوصات اللي ما اتعملتش")) ?? "").trim(),
    falseNoLines: text.includes("فاتورة من غير بنود"),
    falseNoMovements: text.includes("رصيد بلا أي حركة"),
    crashed: text.includes("تعذر تحميل الصفحة"),
  }, null, 1));
  await browser.close();
} finally { wrangler.kill("SIGTERM"); }
