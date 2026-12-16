/**
 * معاينة الوحدة في شاشة الصنف: سطر بالكلام + تحذير لما المعامل أصغر من الوحدة الأساسية.
 * بيفتح «صنف جديد» → تفاصيل أكتر → بيكتب الوحدة التانية ١٢ مرة، وبعدها ٠٫٥، وبيصوّر الاتنين.
 */
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const PORT = 8794;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "00000000-0000-4000-8000-000000000003";
const COMPANY = "c-perf";
const now = Date.now();
const snap = {
  products: { data: [], savedAt: now },
  settings: { data: { store_name: "المندوب", currency: "EGP" }, savedAt: now },
  team: { data: { me: { role: "owner" } }, savedAt: now },
  product_categories: { data: [], savedAt: now },
};

const wrangler = spawn("npx", ["wrangler", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1"], { cwd: ".output", stdio: "ignore" });
const ready = async () => {
  for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/products`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); }
  return false;
};
const setInput = `(el, v) => { const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set; s.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); }`;

try {
  if (!(await ready())) throw new Error("wrangler dev did not come up");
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
  await page.goto(`${BASE}/products`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise((r) => setTimeout(r, 6000));

  const clickText = async (txt) => {
    const ok = await page.evaluate((needle) => {
      const el = [...document.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes(needle));
      if (!el) return false;
      el.click();
      return true;
    }, txt);
    return ok;
  };
  await clickText("صنف جديد");
  await new Promise((r) => setTimeout(r, 1200));
  await clickText("تفاصيل أكتر");
  await new Promise((r) => setTimeout(r, 900));

  const fill = async (labelText, value) =>
    page.evaluate((needle, v, setterSrc) => {
      const setter = eval(setterSrc);
      const label = [...document.querySelectorAll("label")].find((l) => (l.textContent ?? "").includes(needle));
      const input = label?.parentElement?.querySelector("input");
      if (!input) return false;
      setter(input, v);
      return true;
    }, labelText, value, setInput);

  const filledName = await fill("وحدة ثانية", "كرتونة");
  const filledFactor = await fill("الوحدة الثانية = كم وحدة أساسية", "12");
  await new Promise((r) => setTimeout(r, 600));
  const text12 = await page.evaluate(() => document.body.innerText);
  await page.screenshot({ path: "/downloads/unit-preview-12.png", fullPage: false });

  await fill("الوحدة الثانية = كم وحدة أساسية", "0.5");
  await new Promise((r) => setTimeout(r, 600));
  const textHalf = await page.evaluate(() => document.body.innerText);
  await page.screenshot({ path: "/downloads/unit-preview-half.png", fullPage: false });

  console.log(JSON.stringify({ filledName, filledFactor, line12: /1 كرتونة = 12 قطعة/.test(text12), warnHalf: textHalf.includes("أصغر من الأساسية"), sample: text12.split("\n").filter((l) => l.includes("كرتونة") || l.includes("أصغر")).slice(0, 6) }, null, 1));
  await browser.close();
} finally { wrangler.kill("SIGTERM"); }
