/**
 * شاشة «حركة الصنف» بالوحدات: بيع ٦ كراتين معاملها ١٢ على رصيد ١٠.
 * المتوقع: السطر «−6 كرتونة × 12 = 72 قطعة»، و«الرصيد بعد» −62 (بالوحدة الأساسية).
 */
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";
import { writeFileSync } from "node:fs";

const PORT = 8793;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "00000000-0000-4000-8000-000000000002";
const COMPANY = "c-perf";
const now = Date.now();
const product = { id: "p1", name: "استربس اطياب", code: null, unit: "قطعة", unit2_name: "كرتونة", unit2_factor: 12, unit2_price: 1200, cost_price: 10, sale_price: 100, qty: -62, min_qty: 0, category_id: null, stopped_at: null, created_at: new Date(now).toISOString() };
const sale = {
  id: "inv1", number: 12, invoice_type: "credit_sale", party_name: "عميل", created_at: "2026-12-16T10:00:00.000Z", stock_applied: true,
  invoice_items: [{ product_id: "p1", product_name: "استربس اطياب", unit: "كرتونة", qty: 6, price: 1200, total: 7200, unit_factor: 12, unit_cost: 120, discount: 0 }],
};
const snap = {
  products: { data: [product], savedAt: now },
  settings: { data: { store_name: "المندوب", currency: "EGP" }, savedAt: now },
  team: { data: { me: { role: "owner" } }, savedAt: now },
  warehouses: { data: [], savedAt: now },
  stock_transfers: { data: [], savedAt: now },
  stock_movements: { data: [], savedAt: now },
  invoices: { data: [sale], savedAt: now },
  // البنود لازم يكون معاها invoice_id: بيها بنربط السطر بالفاتورة صاحبته.
  invoice_items: { data: sale.invoice_items.map((l, i) => ({ ...l, id: `it${i}`, invoice_id: "inv1" })), savedAt: now },
};
const epoch = "e1";

const wrangler = spawn("npx", ["wrangler", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1"], { cwd: ".output", stdio: "ignore" });
const ready = async () => {
  for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/product-movement`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); }
  return false;
};
try {
  if (!(await ready())) throw new Error("wrangler dev did not come up");
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const seed = await browser.newPage();
  await seed.goto(`${BASE}/product-movement`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await seed.evaluate(async (snapshot, uid, company, epochStamp, mirror) => {
    localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
    localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
    localStorage.setItem(`ocache-v2:epoch:${uid}`, epochStamp);
    localStorage.setItem(`ocache-v2:lines-nonce:${uid}`, "0");
    const prefix = `ocache-v2:u:${uid}:${company}|`;
    await new Promise((resolve) => {
      const req = indexedDB.open("mandoob-offline", 2);
      req.onupgradeneeded = () => { const db = req.result; for (const s of ["snapshots", "entries", "meta"]) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(["entries", "snapshots"], "readwrite");
        const entries = tx.objectStore("entries");
        for (const [k, v] of Object.entries(snapshot)) entries.put({ data: v.data, savedAt: v.savedAt }, prefix + k);
        // النطاق الفعلي اللي التطبيق بيقرا بيه: النونس بيتغيّر مع كل إبطال للنسخة، فبنقراه من
        // اللي التطبيق كتبه بدل ما نخمّنه.
        const nonce = localStorage.getItem(`ocache-v2:lines-nonce:${uid}`) ?? "0";
        const epochNow = localStorage.getItem(`ocache-v2:epoch:${uid}`) ?? "";
        const live = { ...mirror, scope: `${uid}|${company}|${epochNow}|${nonce}` };
        tx.objectStore("snapshots").put(JSON.stringify(live), `ocache-v2:lines:${uid}`);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      };
      req.onerror = () => resolve();
    });
  }, snap, UID, COMPANY, epoch, { scope: "", rows: [sale], fromIso: null, savedAt: now });
  await seed.close();

  const page = await browser.newPage();
  await page.setViewport({ width: 412, height: 1000 });
  await page.setRequestInterception(true);
  page.on("request", (req) => (req.url().startsWith(BASE) ? req.continue() : req.abort()));
  await page.evaluateOnNewDocument((uid, company, epochStamp) => {
    // أوفلاين حقيقي زي موبايل مينا: مفيش شبكة، فالتطبيق يمشي على نسخة الجهاز.
    Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true });
    localStorage.setItem("onboarding-done", "1");
    localStorage.setItem(`account-ask-never:${uid}`, "1");
    localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
    localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
    localStorage.setItem(`ocache-v2:epoch:${uid}`, epochStamp);
    localStorage.setItem(`ocache-v2:lines-nonce:${uid}`, "0");
  }, UID, COMPANY, epoch);
  await page.goto(`${BASE}/product-movement?id=p1`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise((r) => setTimeout(r, 12000));
  // اقفل تنبيه «شغلك على الجهاز ده لوحده» (علامة × فوق يمين الكارت) عشان الصورة تبان.
  await page.mouse.click(403, 324);
  await new Promise((r) => setTimeout(r, 700));
  const text = await page.evaluate(() => document.body.innerText);
  await page.screenshot({ path: "/downloads/movement-units-after.png", fullPage: true });
  writeFileSync("/tmp/movement-units-text.txt", text);
  console.log(JSON.stringify({ has72: /×\s*12/.test(text), text: text.slice(0, 900) }, null, 1));
  await browser.close();
} finally { wrangler.kill("SIGTERM"); }
