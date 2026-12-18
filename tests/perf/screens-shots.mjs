/**
 * صور شاشات حقيقية بالبيانات (أوفلاين): كل شاشة في بروفايل جديد، نفس الزرع، صورة + زمن أول نص.
 * الاستخدام: node tests/perf/screens-shots.mjs [--invoices 2000]
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
const puppeteer = (await import("puppeteer-core")).default;
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
const N = arg("invoices", 2000);
const PORT = 4491, BASE = `http://127.0.0.1:${PORT}`, UID = "u-shots", COMPANY = "c-shots";
const OUT = "/downloads/shots";
mkdirSync(OUT, { recursive: true });

// تواريخ حديثة: التقارير بتقرا فترة الشهر الحالي، فمستندات يناير كانت بتطلع صفر.
const day = (i) => new Date(Date.now() - i * 3600_000).toISOString();
const invoices = Array.from({ length: N }, (_, i) => ({ id: `i${i}`, number: String(90000 + i), invoice_type: i % 5 === 0 ? "purchase" : i % 3 === 0 ? "cash_sale" : "credit_sale", party_id: `c${i % 60}`, party_name: `عميل ${i % 60}`, subtotal: 1000 + i, discount: 0, extra_total: 0, total: 1000 + i, paid_amount: i % 2 ? 500 : 1000, created_at: day(i), notes: null, stock_applied: true }));
const items = Array.from({ length: N * 3 }, (_, i) => ({ id: `it${i}`, invoice_id: `i${i % N}`, product_id: `p${i % 40}`, product_name: `صنف ${i % 40}`, unit: "قطعة", qty: 1 + (i % 5), price: 50 + (i % 40), total: (1 + (i % 5)) * (50 + (i % 40)), unit_cost: 40, unit_factor: 1, discount: 0 }));
for (const inv of invoices) inv.invoice_items = items.filter((it) => it.invoice_id === inv.id);
const payments = Array.from({ length: 200 }, (_, i) => ({ id: `pay${i}`, party_type: "customer", party_id: `c${i % 60}`, party_name: `عميل ${i % 60}`, amount: 100 + i, direction: "in", method: "نقدي", created_at: day(i), notes: null, invoice_id: null }));
const customers = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, name: `عميل ${i}`, kind: "customer", opening_balance: i * 10, phone: `0100000000${i % 10}` }));
const suppliers = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, name: `مورد ${i}`, kind: "supplier", opening_balance: 0, phone: null }));
const products = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, name: `صنف ${i}`, code: String(100 + i), cost_price: 40, sale_price: 60, qty: 100, min_qty: 5, unit: "قطعة" }));
const now = Date.now();
const snap = {};
const put = (k, data, queryKey) => { snap[k] = { data, savedAt: now, ...(queryKey ? { queryKey } : {}) }; };
put("invoices", invoices); put("invoices_page", invoices, ["invoices_page", 300]); put("invoice_items", items);
put("payments", payments); put("customers", customers); put("parties", customers); put("suppliers", suppliers);
put("products", products); put("stock", products);
put("settings", { store_name: "شركة ايس جولد", currency: "EGP", phone: "01000000000", address: "القاهرة" });
put("team", { me: { role: "owner" }, members: [], branches: [{ id: "b1", name: "الرئيسي", is_default: true }] });
put("party_balances", customers.map((c, i) => ({ party_id: c.id, balance: i % 3 === 0 ? 0 : 500 + i })));
put("doc_counts", { counts: { invoices: N, payments: payments.length } });
put("invoices_with_lines_since", invoices);
// مفتاح التقارير = ["invoices_lines_since", fromIso, scope] وfromIso = بداية الشهر بالقاهرة − يوم (ISO كامل).
const fromIso = "2026-11-29T22:00:00.000Z";
for (const scope of ["owner", "none", "self"]) {
  put(`invoices_lines_since_iso_${scope}`, invoices, ["invoices_lines_since", fromIso, scope]);
  put(`invoices_lines_since_day_${scope}`, invoices, ["invoices_lines_since", "2026-12-01", scope]);
} put("lines_mirror", { rows: items, fromIso: null }); put("invoices_by_ids", []);
put("invoice:i0", { ...invoices[0] });
put("expenses", []);
put("targets", []);
put("notifications", []); put("activity", []); put("visits", []); put("orders", []); put("quotations", []); put("cheques", []);

// كل مفاتيح الكاش موجودة (ولو فاضية): أي مفتاح ناقص بيخلي الشاشة تعتبر نفسها «لسه ما نزّلتش».
for (const k of ["orders","wanted","products","customers","suppliers","invoices","invoice_items","invoices_recent","invoices_page","home_summary","party_balances","doc_counts","party_aging","party_invoices","party_payments","member_cash","payments","cheques","price_lists","price_list_prices","expenses","settings","team","notifications","warehouses","product_stock","stock_transfers","stock_movements","quotations","visits","promotions","advances","targets","activity"]) {
  if (!(k in snap)) put(k, []);
}

// scoped variants: الشاشات بتسأل ["expenses","none"] مش ["expenses"] — نزرع الاتنين.
for (const [k, v] of Object.entries({ ...snap })) {
  for (const scope of ["none", "owner", "self"]) snap[`${k}@${scope}`] = { data: v.data, savedAt: now, queryKey: [k, scope] };
}

const server = spawn("npx", ["--yes", "wrangler@3", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1", "--compatibility-date", "2026-12-01"], { cwd: ".output", stdio: "ignore" });
const ready = async () => { for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/parties`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); } return false; };
const screens = [["reports", "/reports"]];
let browser;
try {
  if (!(await ready())) throw new Error("no server");
  browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const out = [];
  for (const [name, path] of screens) {
    const context = await browser.createBrowserContext();
    const seedPage = await context.newPage();
    await seedPage.goto(`${BASE}/parties`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await new Promise((r) => setTimeout(r, 2200));
    await seedPage.evaluate(async (snapshot, uid, company, N, payN) => {
      localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
      localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
      // علامة «القايمة كاملة» اللي شاشات الفلوس بتشترطها (النسخة فاضية أوفلاين = "").
      const mark = (list, rows) => localStorage.setItem(`list-complete-v1:${uid}:${list}`, JSON.stringify({ list, companyId: company, branchId: null, dataVersion: "", rows, windowed: false, proof: "count", at: Date.now() }));
      mark("invoices", N);
      mark("payments", payN);
      // الجهاز «دافّي»: التنزيل الأول خلص (وإلا كل شاشة فلوس بتقول «لسه ما نزلتش»).
      localStorage.setItem(`mandoob-warm:v2:${uid}`, new Date().toISOString());
      await new Promise((resolve) => {
        const req = indexedDB.open("mandoob-offline", 2);
        req.onupgradeneeded = () => { const db = req.result; for (const st of ["snapshots", "entries", "meta"]) if (!db.objectStoreNames.contains(st)) db.createObjectStore(st); };
        req.onsuccess = () => { const db = req.result; const tx = db.transaction("snapshots", "readwrite"); tx.objectStore("snapshots").put(JSON.stringify(snapshot), `ocache-v2:u:${uid}:${company}`); tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); };
        req.onerror = () => resolve();
      });
    }, snap, UID, COMPANY, N, payments.length);
    await seedPage.close();
    const page = await context.newPage();
    await page.setViewport({ width: 412, height: 900 });
    const errs = [];
    page.on("pageerror", (e) => errs.push("pageerror: " + String(e).slice(0, 200)));
    page.on("console", (m) => { if (m.type() === "error") errs.push("console: " + m.text().slice(0, 200)); });
    await page.setRequestInterception(true);
    page.on("request", (req) => (req.url().startsWith(BASE) ? req.continue() : req.abort()));
    await page.evaluateOnNewDocument((uid, company) => {
      window.__errs = [];
      window.addEventListener("unhandledrejection", (e) => { try { window.__errs.push("rej: " + (e.reason && (e.reason.stack || e.reason.message || String(e.reason))).slice(0, 400)); } catch {} });
      window.addEventListener("error", (e) => { try { window.__errs.push("err: " + (e.error && (e.error.stack || e.error.message) || e.message).slice(0, 400)); } catch {} });
      localStorage.setItem("onboarding-done", "1");
      localStorage.setItem(`account-ask-never:${uid}`, "1");
      localStorage.setItem(`anon-prompt-v1:${uid}`, "1");
      localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
      localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
    }, UID, COMPANY);
    const t0 = Date.now();
    await page.goto(BASE + path, { waitUntil: "domcontentloaded", timeout: 60000 });
    let paint = -1;
    for (let i = 0; i < 120; i++) {
      const len = await page.evaluate(() => document.body.innerText.trim().length).catch(() => 0);
      if (len > 120) { paint = Date.now() - t0; break; }
      await new Promise((r) => setTimeout(r, 100));
    }
    await new Promise((r) => setTimeout(r, 6000));
    const shot = `${OUT}/${name}.png`;
    await page.screenshot({ path: shot }).catch(() => {});
    const text = await page.evaluate(() => document.body.innerText.replace(/\n+/g, " / ")).catch(() => "");
    out.push({ name, path, paintMs: paint, shot, head: text, errs });
    if (errs.length) console.log("ERRS " + name + " :: " + errs.slice(0, 4).join(" | "));
    console.log(`SHOT ${name.padEnd(11)} ${String(paint).padStart(5)}ms  ${shot}  ${text.slice(0, 90)}`);
    if (name === "reports") {
      console.log("FULLTEXT " + text.slice(0, 700));
      const errs2 = await page.evaluate(() => window.__errs || []).catch(() => []);
      console.log("STACKS " + JSON.stringify(errs2.slice(0, 4)));
    }
    await page.close();
    await context.close();
  }
} finally { if (browser) await browser.close().catch(() => {}); server.kill("SIGKILL"); }
