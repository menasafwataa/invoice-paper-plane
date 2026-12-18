/**
 * قياس شاشة العملاء بالتفصيل: أول رسم · لحظة ظهور صفوف العملاء · هل ظهر «غير متاح» قبل الأرصدة.
 * نفس ظروف tests/perf/measure.mjs: بناء حقيقي، أوفلاين (كل طلب بره السيرفر مقطوع)، موبايل ٤١٢px.
 *
 * الاستخدام: node tests/perf/parties-balances.mjs [--runs 3] [--invoices 5000]
 */
import { spawn } from "node:child_process";
const puppeteer = (await import("puppeteer-core")).default;
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
const RUNS = arg("runs", 3);
const N = arg("invoices", 5000);
const PORT = 4481, BASE = `http://127.0.0.1:${PORT}`, UID = "u-parties", COMPANY = "c-parties";

const day = (i) => new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString();
const invoices = Array.from({ length: N }, (_, i) => ({ id: `i${i}`, number: String(90000 + i), invoice_type: i % 5 === 0 ? "purchase" : i % 3 === 0 ? "cash_sale" : "credit_sale", party_id: `c${i % 1000}`, party_name: `عميل ${i % 1000}`, subtotal: 1000 + i, discount: 0, total: 1000 + i, paid_amount: i % 2 ? 500 : 1000, created_at: day(i), notes: null, stock_applied: true }));
const items = Array.from({ length: N * 4 }, (_, i) => ({ id: `it${i}`, invoice_id: `i${i % N}`, product_id: `p${i % 500}`, product_name: `صنف ${i % 500}`, unit: "قطعة", qty: 1 + (i % 5), price: 50 + (i % 40), total: 50 + (i % 40), unit_cost: 40, unit_factor: 1, discount: 0 }));
const payments = Array.from({ length: N }, (_, i) => ({ id: `pay${i}`, party_type: "customer", party_id: `c${i % 1000}`, party_name: `طرف ${i}`, amount: 100 + i, direction: "in", method: "نقدي", created_at: day(i), notes: null, invoice_id: null }));
const customers = Array.from({ length: 1000 }, (_, i) => ({ id: `c${i}`, name: `عميل ${i}`, kind: "customer", opening_balance: 0, phone: null }));
const products = Array.from({ length: 500 }, (_, i) => ({ id: `p${i}`, name: `صنف ${i}`, cost_price: 40, sale_price: 60, qty: 100, min_qty: 0, unit: "قطعة" }));
const now = Date.now();
const snap = {};
const put = (k, data, queryKey) => { snap[k] = { data, savedAt: now, ...(queryKey ? { queryKey } : {}) }; };
put("invoices", invoices); put("invoices_page", invoices, ["invoices_page", 300]); put("invoice_items", items);
put("payments", payments); put("customers", customers); put("parties", customers); put("suppliers", []);
put("products", products); put("stock", products); put("settings", { store_name: "المندوب", currency: "EGP" });
put("team", { me: { role: "owner" } });
put("doc_counts", { counts: { invoices: N, payments: N } });
put("party_balances", Array.from({ length: 1000 }, (_, i) => ({ party_id: `c${i}`, balance: (i % 7) * 500 })));
put("invoices_with_lines_since", invoices); put("lines_mirror", { rows: items, fromIso: null }); put("invoices_by_ids", []);

const server = spawn("npx", ["--yes", "wrangler@3", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1", "--compatibility-date", "2026-12-01"], { cwd: ".output", stdio: "ignore" });
const ready = async () => { for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/parties`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); } return false; };
let browser;
try {
  if (!(await ready())) throw new Error("no server");
  browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  // كل لفة في بروفايل جديد نضيف + زرع نفس البيانات: كل رقم «بارد» ومقارن بظروفه.
  const seedInto = async (page) => {
    await page.goto(`${BASE}/parties`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await new Promise((r) => setTimeout(r, 2500));
    await page.evaluate(async (snapshot, uid, company) => {
      localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
      localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
      await new Promise((resolve) => {
        const req = indexedDB.open("mandoob-offline", 2);
        req.onupgradeneeded = () => { const db = req.result; for (const st of ["snapshots", "entries", "meta"]) if (!db.objectStoreNames.contains(st)) db.createObjectStore(st); };
        req.onsuccess = () => { const db = req.result; const tx = db.transaction("snapshots", "readwrite"); tx.objectStore("snapshots").put(JSON.stringify(snapshot), `ocache-v2:u:${uid}:${company}`); tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); };
        req.onerror = () => resolve();
      });
    }, snap, UID, COMPANY);
  };
  const runs = [];
  for (let r = 0; r < RUNS; r++) {
    const context = await browser.createBrowserContext();
    const seedPage = await context.newPage();
    await seedInto(seedPage);
    await seedPage.close();
    const page = await context.newPage();
    await page.setViewport({ width: 412, height: 900 });
    await page.setRequestInterception(true);
    page.on("request", (req) => (req.url().startsWith(BASE) ? req.continue() : req.abort()));
    const flagOffline = process.argv.includes("--flag-offline");
    await page.evaluateOnNewDocument((uid, company, flag) => {
      if (flag) Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true });
      localStorage.setItem("onboarding-done", "1");
      localStorage.setItem(`account-ask-never:${uid}`, "1");
      localStorage.setItem(`anon-prompt-v1:${uid}`, "1");
      localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
      localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
    }, UID, COMPANY, flagOffline);
    const t0 = Date.now();
    await page.goto(`${BASE}/parties`, { waitUntil: "domcontentloaded", timeout: 60000 });
    // مراقب في الصفحة نفسها بدل ما نقرا innerText كل ٥٠ مللي (القراءة نفسها كانت بتغلي القياس).
    await page.evaluateOnNewDocument(() => {
      window.__m = { firstText: -1, firstRow: -1, unavailable: false, rowText: "", unavailableAt: -1, balanceAt: -1 };
      const tick = () => {
        const m = window.__m;
        const text = document.body ? document.body.innerText : "";
        if (m.firstText < 0 && text.trim().length > 0) m.firstText = performance.now();
        if (/غير متاح/.test(text)) { m.unavailable = true; if (m.unavailableAt < 0) m.unavailableAt = performance.now(); }
        if (m.balanceAt < 0 && /(المستحق على العميل|رصيد للعميل)/.test(text)) m.balanceAt = performance.now();
        if (m.firstRow < 0) {
          const hit = /عميل\s*\d+/.exec(text);
          if (hit) { m.firstRow = performance.now(); m.rowText = hit[0]; }
        }
        if (m.firstText < 0 || m.firstRow < 0) setTimeout(tick, 16);
      };
      document.addEventListener("DOMContentLoaded", tick);
    });
    await page.goto(`${BASE}/parties`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await new Promise((res) => setTimeout(res, 12000));
    const m = await page.evaluate(() => window.__m).catch(() => ({ firstText: -1, firstRow: -1, unavailable: false, rowText: "", unavailableAt: -1, balanceAt: -1 }));
    const stillUnavailable = await page.evaluate(() => /غير متاح/.test(document.body.innerText)).catch(() => null);
    const firstText = m.firstText < 0 ? -1 : Math.round(m.firstText);
    const firstRow = m.firstRow < 0 ? -1 : Math.round(m.firstRow);
    const sawUnavailable = m.unavailable;
    const rowText = m.rowText;
    await page.screenshot({ path: `/downloads/parties-run${r + 1}.png` }).catch(() => {});
    const finalText = await page.evaluate(() => document.body.innerText.slice(0, 400)).catch(() => "");
    runs.push({ firstTextMs: firstText, firstRowMs: firstRow, sawUnavailable, unavailableAtMs: m.unavailableAt < 0 ? -1 : Math.round(m.unavailableAt), balanceAtMs: m.balanceAt < 0 ? -1 : Math.round(m.balanceAt), stillUnavailableAt12s: stillUnavailable, rowText, head: finalText.replace(/\n/g, " / ").slice(0, 220) });
    await page.close();
    await context.close();
  }
  console.log(JSON.stringify({ invoices: N, customers: customers.length, runs }, null, 1));
} finally { if (browser) await browser.close().catch(() => {}); server.kill("SIGKILL"); }
