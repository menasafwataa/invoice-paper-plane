/**
 * إثبات إن شاشة الجرد بتسجّل اللي بيكتبه بالوحدة الأساسية زي ما هو:
 * صنف «استربس اطياب» معامله ١٢ ورصيده 36 قطعة. لو عدّ 3 كراتين وكتب 3، الرصيد المفروض يبقى 3 —
 * يعني العدّ بالكراتين بيتسجّل قطع. (مش باتش: قياس للسبب اللي مينا شايفه.)
 */
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";
import { writeFileSync } from "node:fs";

const PORT = 8801;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "00000000-0000-4000-8000-000000000004";
const COMPANY = "c-perf";
const now = Date.now();
const product = { id: "p1", name: "استربس اطياب", code: null, unit: "قطعة", unit2_name: "كرتونة", unit2_factor: 12, unit2_price: 1200, cost_price: 10, sale_price: 100, qty: 36, min_qty: 0, category_id: null, stopped_at: null, created_at: new Date(now).toISOString() };
const snap = {
  products: { data: [product], savedAt: now },
  settings: { data: { store_name: "المندوب", currency: "EGP" }, savedAt: now },
  team: { data: { me: { role: "owner" } }, savedAt: now },
  product_categories: { data: [], savedAt: now },
};

const wrangler = spawn("npx", ["wrangler", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1", "--compatibility-date", "2026-12-01"], { cwd: ".output", stdio: "ignore" });
const ready = async () => {
  for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/inventory`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); }
  return false;
};
try {
  if (!(await ready())) throw new Error("wrangler dev did not come up");
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const seed = await browser.newPage();
  await seed.goto(`${BASE}/inventory`, { waitUntil: "domcontentloaded", timeout: 60000 });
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
    localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
    localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
  }, UID, COMPANY);
  await page.goto(`${BASE}/inventory`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise((r) => setTimeout(r, 6000));

  const before = await page.evaluate(() => document.body.innerText);
  const clickText = async (needle) => page.evaluate((n) => {
    const el = [...document.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes(n));
    if (!el) return false;
    el.click();
    return true;
  }, needle);

  const started = await clickText("بدء جرد المخزون");
  await new Promise((r) => setTimeout(r, 900));
  // اختيار وحدة العدّ: كرتونة (معامل ١٢)
  const choseCarton = await page.evaluate(() => {
    const el = [...document.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === "كرتونة");
    if (!el) return false;
    el.click();
    return true;
  });
  await new Promise((r) => setTimeout(r, 500));
  const placeholder = await page.evaluate(() => document.querySelector("input[placeholder]")?.getAttribute("placeholder") ?? null);
  // اكتب 3 في خانة الصنف
  const typed = await page.evaluate(() => {
    const input = document.querySelector("input[inputmode='decimal']");
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(input, "3");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  });
  await new Promise((r) => setTimeout(r, 900));
  const typedText = await page.evaluate(() => document.body.innerText);
  await page.screenshot({ path: "/downloads/stocktake-typed.png", fullPage: false });
  const approved = await clickText("اعتماد الجرد");
  await new Promise((r) => setTimeout(r, 2500));
  const after = await page.evaluate(() => document.body.innerText);
  await page.screenshot({ path: "/downloads/stocktake-after.png", fullPage: false });
  writeFileSync("/tmp/stocktake-before.txt", before);
  writeFileSync("/tmp/stocktake-after.txt", after);
  console.log(JSON.stringify({
    started, choseCarton, typed, approved,
    diffLine: typedText.split("\n").filter((l) => l.includes("بالنظام") || l.includes("الفرق") || l.includes("هيتغير")).slice(0, 4),
    afterLine: after.split("\n").filter((l) => l.includes("استربس") || l.includes("36") || l.includes("قطعة")).slice(0, 4),
    has36: /36/.test(after),
    has3Only: !/36/.test(after) && /(^|\n)3(\n|$)/.test(after),
  }, null, 1));
  await browser.close();
} finally { wrangler.kill("SIGTERM"); }
