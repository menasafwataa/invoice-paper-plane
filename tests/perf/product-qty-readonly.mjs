/** شاشة تعديل الصنف: خانة الكمية مقروءة + لينك «الرصيد بيتغيّر من الجرد». */
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const PORT = 8813;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "00000000-0000-4000-8000-000000000019";
const COMPANY = "c-perf";
const now = Date.now();
const product = { id: "p1", name: "اطياب استربس ١ كيلو", code: null, unit: "قطعة", unit2_name: null, unit2_factor: null, unit2_price: null, cost_price: 158, sale_price: 166, qty: 10, min_qty: 0, category_id: null, stopped_at: null, created_at: new Date(now).toISOString() };
const snap = {
  products: { data: [product], savedAt: now },
  settings: { data: { store_name: "المندوب", currency: "EGP" }, savedAt: now },
  team: { data: { me: { role: "owner" } }, savedAt: now },
  product_categories: { data: [], savedAt: now },
};
const wrangler = spawn("npx", ["wrangler", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1", "--compatibility-date", "2026-12-01"], { cwd: ".output", stdio: "ignore" });
const ready = async () => { for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/products`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); } return false; };
try {
  if (!(await ready())) throw new Error("no wrangler");
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const seed = await browser.newPage();
  await seed.goto(`${BASE}/products`, { waitUntil: "domcontentloaded", timeout: 60000 });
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
  await page.goto(`${BASE}/products`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise((r) => setTimeout(r, 6000));
  const opened = await page.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? "").includes("تعديل"));
    if (!btn) return false;
    btn.click();
    return true;
  });
  await new Promise((r) => setTimeout(r, 1500));
  const text = await page.evaluate(() => document.body.innerText);
  const qtyInput = await page.evaluate(() => {
    const labels = [...document.querySelectorAll("label")];
    const l = labels.find((x) => (x.textContent ?? "").trim() === "الكمية");
    const input = l?.parentElement?.querySelector("input");
    return input ? { disabled: input.disabled, readOnly: input.readOnly, value: input.value } : null;
  });
  await page.screenshot({ path: "/downloads/product-qty-readonly.png", fullPage: false });
  console.log(JSON.stringify({ opened, qtyInput, hasLink: text.includes("الرصيد بيتغيّر من الجرد") }, null, 1));
  await browser.close();
} finally { wrangler.kill("SIGTERM"); }
