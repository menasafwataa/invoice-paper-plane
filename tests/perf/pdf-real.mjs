/**
 * مسار PDF بالتنفيذ: بيفتح شاشة الفاتورة على البناء الحقيقي، بيضغط «مشاركة PDF»، وبينتظر الملف
 * ينزل على القرص — يعني بيشغّل buildPdfFile/renderDocImage/jsPDF الحقيقيين جوه المتصفح.
 *
 * الاستخدام: node tests/perf/pdf-real.mjs
 */
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, statSync, rmSync } from "node:fs";
const puppeteer = (await import("puppeteer-core")).default;
const PORT = 4495, BASE = `http://127.0.0.1:${PORT}`, UID = "u-pdf", COMPANY = "c-pdf";
const DIR = "/downloads/pdf";
mkdirSync(DIR, { recursive: true });
for (const f of readdirSync(DIR)) rmSync(`${DIR}/${f}`);

const now = Date.now();
const iso = (h) => new Date(now - h * 3600_000).toISOString();
const items = Array.from({ length: 40 }, (_, i) => ({ id: `l${i}`, invoice_id: "i1", product_id: `p${i}`, product_name: `صنف رقم ${i + 1} طويل الاسم شوية`, unit: "قطعة", qty: 1 + (i % 5), price: 50 + i, total: (1 + (i % 5)) * (50 + i), unit_cost: 40, unit_factor: 1, discount: 0 }));
const invoice = { id: "i1", number: "90001", invoice_type: "credit_sale", party_id: "c1", party_name: "عميل تجريبي أول", subtotal: items.reduce((s, it) => s + it.total, 0), discount: 0, extra_total: 0, total: items.reduce((s, it) => s + it.total, 0), paid_amount: 500, created_at: iso(2), notes: "ملاحظة", stock_applied: true, invoice_items: items };
const customers = [{ id: "c1", name: "عميل تجريبي أول", phone: "01111111111", opening_balance: 0, kind: "customer" }];
const products = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, name: `صنف رقم ${i + 1}`, code: String(100 + i), cost_price: 40, sale_price: 60, qty: 100, min_qty: 0, unit: "قطعة" }));
const snap = {};
const put = (k, data, queryKey) => { snap[k] = { data, savedAt: now, ...(queryKey ? { queryKey } : {}) }; };
put("invoices", [invoice]); put("invoices_page", [invoice], ["invoices_page", 300]); put("invoice_items", items);
put("customers", customers); put("parties", customers); put("suppliers", []); put("products", products); put("stock", products);
put("payments", []); put("expenses", []); put("targets", []); put("settings", { store_name: "شركة ايس جولد", currency: "EGP", phone: "01000000000", address: "القاهرة" });
put("team", { me: { role: "owner" }, members: [], branches: [{ id: "b1", name: "الرئيسي", is_default: true }] });
put("party_balances", [{ party_id: "c1", balance: 1000 }]); put("doc_counts", { counts: { invoices: 1, payments: 0 } });
put("invoice:i1", invoice);
for (const k of ["orders", "wanted", "cheques", "price_lists", "price_list_prices", "warehouses", "product_stock", "stock_transfers", "stock_movements", "quotations", "visits", "promotions", "advances", "notifications", "activity", "product_categories", "invoices_recent", "home_summary", "party_aging", "member_cash", "invoices_by_ids", "invoices_with_lines_since", "lines_mirror"]) if (!(k in snap)) put(k, []);

const server = spawn("npx", ["--yes", "wrangler@3", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1", "--compatibility-date", "2026-12-01"], { cwd: ".output", stdio: "ignore" });
const ready = async () => { for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/invoice/i1`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); } return false; };
let browser;
try {
  if (!(await ready())) throw new Error("no server");
  browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const context = await browser.createBrowserContext();
  const seedPage = await context.newPage();
  await seedPage.goto(`${BASE}/invoice/i1`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise((r) => setTimeout(r, 2200));
  await seedPage.evaluate(async (snapshot, uid, company) => {
    localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
    localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
    localStorage.setItem(`list-complete-v1:${uid}:invoices`, JSON.stringify({ list: "invoices", companyId: company, branchId: null, dataVersion: "", rows: 1, windowed: false, proof: "count", at: Date.now() }));
    localStorage.setItem(`list-complete-v1:${uid}:payments`, JSON.stringify({ list: "payments", companyId: company, branchId: null, dataVersion: "", rows: 0, windowed: false, proof: "count", at: Date.now() }));
    localStorage.setItem(`mandoob-warm:v2:${uid}`, new Date().toISOString());
    await new Promise((resolve) => {
      const req = indexedDB.open("mandoob-offline", 2);
      req.onupgradeneeded = () => { const db = req.result; for (const st of ["snapshots", "entries", "meta"]) if (!db.objectStoreNames.contains(st)) db.createObjectStore(st); };
      req.onsuccess = () => { const db = req.result; const tx = db.transaction("snapshots", "readwrite"); tx.objectStore("snapshots").put(JSON.stringify(snapshot), `ocache-v2:u:${uid}:${company}`); tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); };
      req.onerror = () => resolve();
    });
  }, snap, UID, COMPANY);
  await seedPage.close();

  const page = await context.newPage();
  await page.setViewport({ width: 412, height: 900 });
  await page.setRequestInterception(true);
  page.on("request", (req) => (req.url().startsWith(BASE) ? req.continue() : req.abort()));
  await page.evaluateOnNewDocument((uid, company) => {
    localStorage.setItem("onboarding-done", "1");
    localStorage.setItem(`account-ask-never:${uid}`, "1");
    localStorage.setItem(`anon-prompt-v1:${uid}`, "1");
    localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
    localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
  }, UID, COMPANY);
  const client = await page.createCDPSession();
  await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: DIR });
  await page.goto(`${BASE}/invoice/i1`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise((r) => setTimeout(r, 3500));
  const clicked = await page.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => (b.textContent || "").includes("مشاركة PDF"));
    if (!btn) return false;
    btn.click();
    return true;
  });
  console.log("CLICK " + clicked);
  for (let i = 0; i < 60; i++) {
    const files = readdirSync(DIR).filter((f) => f.endsWith(".pdf"));
    if (files.length) { console.log("PDF " + files[0] + " " + statSync(`${DIR}/${files[0]}`).size); break; }
    await new Promise((r) => setTimeout(r, 500));
  }
  await page.close();
  await context.close();
} finally { if (browser) await browser.close().catch(() => {}); server.kill("SIGKILL"); }
