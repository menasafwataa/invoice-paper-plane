/**
 * قياس التنقل الداخلي: من ضغطة زر الشريط السفلي لحد ما نص الشاشة التانية يظهر.
 * (measure.mjs بيقيس تحميل صفحة، وده مش سؤال «التنقل بطيء».)
 *
 * الاستخدام: node tests/perf/nav-measure.mjs [--runs 3] [--invoices 5000]
 */
import { spawn } from "node:child_process";

const puppeteer = (await import("puppeteer-core")).default;
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
const RUNS = arg("runs", 3);
const N = arg("invoices", 5000);
const PORT = 4471;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "u-nav";
const COMPANY = "c-nav";

const day = (i) => new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString();
const invoices = Array.from({ length: N }, (_, i) => ({
  id: `i${i}`, number: String(90000 + i), invoice_type: i % 5 === 0 ? "purchase" : i % 3 === 0 ? "cash_sale" : "credit_sale",
  party_id: `c${i % 1000}`, party_name: `عميل ${i % 1000}`, subtotal: 1000 + i, discount: 0, total: 1000 + i,
  paid_amount: i % 2 ? 500 : 1000, created_at: day(i), notes: null, stock_applied: true,
}));
const items = Array.from({ length: N * 4 }, (_, i) => ({
  id: `it${i}`, invoice_id: `i${i % N}`, product_id: `p${i % 500}`, product_name: `صنف ${i % 500}`,
  unit: "قطعة", qty: 1 + (i % 5), price: 50 + (i % 40), total: 50 + (i % 40), unit_cost: 40, unit_factor: 1, discount: 0,
}));
const payments = Array.from({ length: N }, (_, i) => ({
  id: `pay${i}`, party_type: i % 4 === 0 ? "supplier" : "customer", party_id: `c${i % 1000}`, party_name: `طرف ${i}`,
  amount: 100 + i, direction: "in", method: "نقدي", created_at: day(i), notes: null, invoice_id: null,
}));
const customers = Array.from({ length: 1000 }, (_, i) => ({ id: `c${i}`, name: `عميل ${i}`, kind: "customer", opening_balance: 0, phone: null }));
const products = Array.from({ length: 500 }, (_, i) => ({ id: `p${i}`, name: `صنف ${i}`, cost_price: 40, sale_price: 60, qty: 100, min_qty: 0, unit: "قطعة" }));
const now = Date.now();
const snap = {};
const put = (k, data, queryKey) => { snap[k] = { data, savedAt: now, ...(queryKey ? { queryKey } : {}) }; };
put("invoices", invoices); put("invoices_page", invoices, ["invoices_page", 300]); put("invoice_items", items);
put("payments", payments); put("customers", customers); put("parties", customers); put("suppliers", []);
put("products", products); put("stock", products); put("settings", { store_name: "المندوب", currency: "EGP" });
put("team", { me: { role: "owner" } }); put("party_balances", customers.map((c) => ({ party_id: c.id, balance: 0 })));
put("invoices_with_lines_since", invoices); put("lines_mirror", { rows: items, fromIso: null }); put("doc_counts", { counts: { invoices: N, payments: N } }); put("invoices_by_ids", []);

const server = spawn("npx", ["--yes", "wrangler@3", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1", "--compatibility-date", "2026-12-01"], { cwd: ".output", stdio: "ignore" });
const ready = async () => { for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/invoices`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); } return false; };

let browser;
try {
  if (!(await ready())) throw new Error("no wrangler");
  browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const seed = await browser.newPage();
  await seed.goto(`${BASE}/invoices`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise((r) => setTimeout(r, 2500));
  await seed.evaluate(async (snapshot, uid, company) => {
    localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
    localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
    await new Promise((resolve) => {
      const req = indexedDB.open("mandoob-offline", 2);
      req.onupgradeneeded = () => { const db = req.result; for (const s of ["snapshots", "entries", "meta"]) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("snapshots", "readwrite");
        tx.objectStore("snapshots").put(JSON.stringify(snapshot), `ocache-v2:u:${uid}:${company}`);
        tx.oncomplete = () => resolve(); tx.onerror = () => resolve();
      };
      req.onerror = () => resolve();
    });
  }, snap, UID, COMPANY);
  await seed.close();

  const hops = [
    ["/invoices", "العملاء", "/parties", "عميل جديد"],
    ["/parties", "الفواتير", "/invoices", "فلاتر"],
    ["/invoices", "المخزون", "/inventory", "قيمة المخزون"],
    ["/invoices", "التقارير", "/reports", "تقرير مبيعات"],
  ];
  const out = {};
  for (const [from, label, to, marker] of hops) {
    const times = [];
    for (let r = 0; r < RUNS; r++) {
      const page = await browser.newPage();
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
      await page.goto(BASE + from, { waitUntil: "domcontentloaded", timeout: 60000 });
      await new Promise((res) => setTimeout(res, 3000));
      const clicked = await page.evaluate((text) => {
        const links = [...document.querySelectorAll("a")];
        const hit = links.find((a) => (a.textContent || "").includes(text));
        if (!hit) return false;
        hit.click();
        return true;
      }, label);
      if (!clicked) { times.push(-1); await page.close(); continue; }
      const t0 = Date.now();
      try {
        await page.waitForFunction((want, mark) => location.pathname === want && document.body.innerText.includes(mark), { timeout: 20000, polling: 20 }, to, marker);
      } catch { /* marker */ }
      const ms = Date.now() - t0;
      times.push(ms);
      await page.close();
    }
    const ok = times.filter((t) => t > 0);
    out[`${from} → ${to}`] = { runs: times, median: ok.length ? ok.sort((a, b) => a - b)[Math.floor(ok.length / 2)] : -1 };
  }
  console.log(JSON.stringify({ invoices: N, runs: RUNS, hops: out }, null, 1));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill("SIGKILL");
}
