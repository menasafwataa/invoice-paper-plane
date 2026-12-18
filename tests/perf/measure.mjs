/**
 * قياس زمن أول رسم للشاشات أوفلاين — هارنس محفوظ في الريبو، مش في /tmp.
 *
 * الاستخدام (من جذر الريبو):
 *   npm run build && node tests/perf/measure.mjs [--runs 3] [--invoices 10000]
 *
 * بيشتغل إزاي:
 *   ١. بيشغّل البناء الحقيقي (`.output`) على wrangler dev محلي (نفس الـworker اللي بينزل للموبايل).
 *   ٢. بيفتح Chrome ويقطع كل طلب مش رايح للسيرفر المحلي — يعني **السيرفر مش موجود** زي أوفلاين.
 *   ٣. بيزرع نسخة الجهاز (IndexedDB: mandoob-offline/snapshots) بحجم بيانات مينا (١٠ آلاف فاتورة،
 *      ٦٠ ألف بند، ١٠ آلاف سداد، ١٠٠٠ عميل، ٥٠٠ صنف) + جلسة محلية + نطاق الشركة.
 *   ٤. بيقيس من أول التنقل لحد ما نص الشاشة يظهر (نفس تعريف «أول رسم» اللي اتقاس بيه قبل كده).
 * بيطبع JSON فيه min/median لكل شاشة، **وبيسجّل سطر مرجعي** في `tests/perf/results.jsonl` (نسخة
 * البرنامج + الحجم + كل تشغيل) عشان نعرف بنتحسن ولا بنتراجع من نسخة لنسخة. الأرقام دي للمقارنة
 * قبل/بعد على نفس الجهاز ونفس الهارنس.
 */
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

// مش جزء من devDependencies: الهارنس محتاج متصفح على الجهاز اللي بيقيس بس.
//   npm i --no-save puppeteer-core
let puppeteer;
try {
  puppeteer = (await import("puppeteer-core")).default;
} catch {
  console.error("محتاج: npm i --no-save puppeteer-core  (وبعدها شغّل الأمر تاني)");
  process.exit(1);
}

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
};
const RUNS = arg("runs", 3);
const N = { invoices: arg("invoices", 10000), payments: arg("payments", 10000), customers: 1000, suppliers: 100, products: 500 };
const PORT = 4319;
const BASE = `http://127.0.0.1:${PORT}`;
const UID = "u-perf";

const day = (i) => new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString();
const invoices = Array.from({ length: N.invoices }, (_, i) => ({
  id: `i${i}`, invoice_type: i % 5 === 0 ? "purchase" : i % 3 === 0 ? "cash_sale" : "credit_sale",
  party_id: `c${i % N.customers}`, party_name: `عميل ${i % N.customers}`, subtotal: 1000 + i, discount: 0,
  total: 1000 + i, paid_amount: i % 2 ? 500 : 1000, created_at: day(i), notes: null, stock_applied: true,
}));
const items = Array.from({ length: N.invoices * 6 }, (_, i) => ({
  id: `it${i}`, invoice_id: `i${i % N.invoices}`, product_id: `p${i % N.products}`, product_name: `صنف ${i % N.products}`,
  unit: "قطعة", qty: 1 + (i % 5), price: 50 + (i % 40), total: 50 + (i % 40), unit_cost: 40, unit_factor: 1, discount: 0,
}));
const payments = Array.from({ length: N.payments }, (_, i) => ({
  id: `pay${i}`, party_type: i % 4 === 0 ? "supplier" : "customer", party_id: i % 4 === 0 ? `s${i % N.suppliers}` : `c${i % N.customers}`,
  party_name: `طرف ${i}`, amount: 100 + i, direction: "in", method: "cash", created_at: day(i), notes: null,
}));
const customers = Array.from({ length: N.customers }, (_, i) => ({ id: `c${i}`, name: `عميل ${i}`, kind: "customer", opening_balance: 0, phone: null }));
const suppliers = Array.from({ length: N.suppliers }, (_, i) => ({ id: `s${i}`, name: `مورد ${i}`, kind: "supplier", opening_balance: 0, phone: null }));
const products = Array.from({ length: N.products }, (_, i) => ({ id: `p${i}`, name: `صنف ${i}`, cost_price: 40, sale_price: 60, qty: 100, min_qty: 0, unit: "قطعة" }));
const now = Date.now();
const snap = {};
const put = (k, data, queryKey) => { snap[k] = { data, savedAt: now, ...(queryKey ? { queryKey } : {}) }; };
put("invoices", invoices); put("invoices_page", invoices, ["invoices_page", 300]); put("invoice_items", items);
put("payments", payments); put("customers", customers); put("suppliers", suppliers); put("products", products);
put("settings", { store_name: "المندوب", currency: "EGP" }); put("team", { me: { role: "owner" } });
put("party_invoices", invoices.filter((i) => i.party_id === "c7"));
put("party_payments", payments.filter((p) => p.party_id === "c7"));
put("invoice:i7", { ...invoices[7], invoice_items: items.filter((it) => it.invoice_id === "i7") });
const SNAP = JSON.stringify(snap);

const wrangler = spawn("npx", ["wrangler", "dev", "-c", "server/wrangler.json", "--port", String(PORT), "--ip", "127.0.0.1"], {
  cwd: ".output", stdio: "ignore",
});
console.error("PHASE spawn");
const ready = async () => {
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(`${BASE}/invoices`);
      if (r.ok) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};

try {
  if (!(await ready())) throw new Error("wrangler dev did not come up");
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const seed = await browser.newPage();
  await seed.goto(`${BASE}/invoices`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await seed.evaluate(async (snapshot, uid, company) => {
    localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
    localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
    await new Promise((resolve) => {
      const req = indexedDB.open("mandoob-offline", 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of ["snapshots", "entries", "meta"]) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("snapshots", "readwrite");
        tx.objectStore("snapshots").put(snapshot, `ocache-v2:u:${uid}:${company}`);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      };
      req.onerror = () => resolve();
    });
  }, SNAP, UID, "c-perf");
  await seed.close();
  console.error("PHASE seeded");

  const results = {};
  // شاشة خفيفة كخط أساس للبدء (boot): الفرق بينها وبين شاشة الفواتير هو شغل الشاشة نفسها.
  const routes = [
    ["about", "/about", "المندوب"],

    // التلاتة اللي مينا شافهم أبطأ من ثانية على موبايله.
    ["parties", "/parties", "العملاء"],
    ["products", "/products", "الأصناف"],
  ];
  for (const [name, path, marker] of routes) {
    console.error("PHASE route " + name);
    const wantProfile = process.argv.includes("--profile") && name === "parties";
    const runs = [];
    for (let r = 0; r < RUNS; r++) {
      const page = await browser.newPage();
      await page.setViewport({ width: 412, height: 900 });
      await page.setRequestInterception(true);
      page.on("request", (req) => (req.url().startsWith(BASE) ? req.continue() : req.abort()));
      await page.evaluateOnNewDocument((uid, company) => {
        localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: uid } }));
        localStorage.setItem(`scope-v1:${uid}`, JSON.stringify({ company_id: company, branch_id: null }));
      }, UID, "c-perf");
      if (wantProfile) {
        const cdp = await page.target().createCDPSession();
        await cdp.send("Profiler.enable");
        await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
        await cdp.send("Profiler.start");
        page.__cdp = cdp;
      }
      const t0 = Date.now();
      await page.goto(BASE + path, { waitUntil: "domcontentloaded", timeout: 60000 });
      let ok = true;
      try {
        await page.waitForFunction((m) => document.body.innerText.includes(m), { timeout: 30000, polling: 25 }, marker);
      } catch { ok = false; }
      if (wantProfile && page.__cdp) {
        const { profile } = await page.__cdp.send("Profiler.stop");
        const self = new Map();
        const byId = new Map(profile.nodes.map((n) => [n.id, n]));
        const counts = new Map();
        for (const id of profile.samples ?? []) counts.set(id, (counts.get(id) ?? 0) + 1);
        for (const [id, c] of counts) {
          const n = byId.get(id);
          if (!n) continue;
          const key = `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber}`;
          self.set(key, (self.get(key) ?? 0) + c);
        }
        const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
        console.error("PROFILE " + name + "\n" + top.map(([k, c]) => `  ${c}  ${k}`).join("\n"));
      }
      runs.push({ ms: Date.now() - t0, marker: ok, paint: await page.evaluate(() => Math.round(performance.now())) });
      await page.close();
    }
    // أول تشغيل في كل شاشة بيتشال من الحساب: بيشيل تجميد الـworker وتحميل الـchunks الأول، ولو
    // اتعدّ كان بيقلب المتوسط (شوفنا ١٥.٦ ثانية لـ/about في تشغيل واحد بارد). بيتسجل لوحده.
    const cold = runs[0];
    const warm = runs.slice(1);
    const ms = warm.map((r) => r.ms).sort((a, b) => a - b);
    console.log(`RESULT ${name} ${JSON.stringify(runs)}`);
    results[name] = {
      coldMs: cold.ms,
      runs: warm.map((r) => r.ms),
      min: ms[0],
      median: ms[Math.floor(ms.length / 2)],
      markerSeen: runs.every((r) => r.marker),
    };
  }
  const version = existsSync("android-apk/VERSION_NAME") ? readFileSync("android-apk/VERSION_NAME", "utf8").trim() : "?";
  const code = existsSync("android-apk/VERSION_CODE") ? readFileSync("android-apk/VERSION_CODE", "utf8").trim() : "?";
  const line = {
    at: new Date().toISOString(),
    version: `${version} (${code})`,
    label: arg("label", "") || undefined,
    volume: N,
    runs: RUNS,
    results: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, { coldMs: v.coldMs, min: v.min, median: v.median }])),
  };
  appendFileSync("tests/perf/results.jsonl", JSON.stringify(line) + "\n");
  console.log(JSON.stringify({ volume: N, results }, null, 1));
  console.log(`سطر مرجعي اتسجل في tests/perf/results.jsonl — نسخة ${line.version}`);
  await browser.close();
} finally {
  wrangler.kill("SIGTERM");
}
