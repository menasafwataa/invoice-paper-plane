/**
 * بوابة النسخ: السبعة اختبارات اللي أي نسخة لازم تعدّيها، على البيانات الحقيقية المحمّلة على الجهاز.
 * القاعدة: FAIL في أي خطوة = النسخة مرفوضة.
 *
 * node tests/perf/gate-run.mjs [--label vc401] [--skip-seed]
 */
import { arg, openBrowser, sleep, startStack } from "./gate-lib.mjs";

const LABEL = arg("label", "run");
const PROFILE = "/tmp/gate-profile";
const INVOICES = [
  { number: "16722", id: "29b0dbb4-a237-4a42-8e7a-98d4d0504b57", fileLines: 2 },
  { number: "16726", id: "e92c36cf-56bb-4ae7-b876-911e36c0ca07", fileLines: 0 },
  { number: "16711", id: "437d2883-ecd6-4434-a629-833528b6f5ea", fileLines: 2 },
  { number: "16714", id: "4651e867-d35f-4f2a-bb7d-bb65b5e919a3", fileLines: 9 },
];
const TABS = ["الرئيسية", "الفواتير", "المخزون", "الحسابات", "التقارير", "الإعدادات"];
const results = [];
const rec = (step, ok, ms, note) => {
  results.push({ step, verdict: ok ? "PASS" : "FAIL", ms, note });
  console.log(`${ok ? "PASS" : "FAIL"} · ${step} · ${ms}ms · ${note}`);
};

const stack = await startStack({ profile: "gate", profileDir: PROFILE });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
try {
  // 1) الرئيسية
  await page.navigate("/");
  const home = await page.waitFor(`document.body && document.body.innerText.includes("أرقام الشركة كلها")`, { timeout: 20000 });
  rec("1 · فتح الرئيسية", home.ok && home.ms < 1000, home.ms, home.ok ? "الشاشة ظهرت" : "مظهرتش");
  await page.shot("/tmp/gate-1-home.png");

  // 2) قايمة الفواتير واللودر
  await page.navigate("/invoices");
  const inv = await page.waitFor(
    `document.body && /\\b16\\d{3}\\b/.test(document.body.innerText) && !document.body.innerText.includes("جارٍ التحميل")`,
    { timeout: 20000 },
  );
  const invCount = await page.evalJs(`document.querySelectorAll('a[href*="/invoice/"]').length`);
  rec("2 · قايمة الفواتير + اللودر يقفل", inv.ok && inv.ms < 1000, inv.ms, `صفوف على الشاشة: ${invCount}`);
  await page.shot("/tmp/gate-2-invoices.png");

  // 3) فتح الفواتير المحفوظة ببنودها
  for (const t of INVOICES) {
    await page.navigate(`/invoice/${t.id}`);
    const open = await page.waitFor(`document.body && document.body.innerText.includes("${t.number}")`, { timeout: 20000 });
    const txt = await page.evalJs(`document.body.innerText`);
    const saysMissing = txt.includes("بنود الفاتورة مش على الجهاز");
    const linesOnScreen = await page.evalJs(
      `document.body.innerText.split("\\n").filter((l) => /\\d+ (قطعة|كيلو|علبة|كرتونة|شكارة)/.test(l)).length`,
    );
    const ok = open.ok && !saysMissing && (t.fileLines === 0 ? true : linesOnScreen > 0);
    rec(
      `3 · فاتورة ${t.number}`,
      ok,
      open.ms,
      `بنود في الملف: ${t.fileLines} · على الشاشة: ${linesOnScreen}${saysMissing ? " · البرنامج بيقول البنود مش على الجهاز" : ""}`,
    );
    await page.shot(`/tmp/gate-3-${t.number}.png`);
  }

  // 4) اقتراحات الصنف
  await page.navigate("/new-invoice");
  const newInv = await page.waitFor(`document.body && document.body.innerText.includes("صنف")`, { timeout: 20000 });
  const typed = await page.evalJs(`(() => {
    const inputs = [...document.querySelectorAll("input")].filter((e) => e.offsetParent !== null);
    const el = inputs.find((e) => (e.placeholder || "").includes("صنف")) || inputs[0];
    if (!el) return "no-input";
    el.focus();
    el.value = "با";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return (el.placeholder || "") + "|" + el.type;
  })()`);
  await sleep(1200);
  const sugg = await page.evalJs(`(() => {
    const txt = document.body.innerText;
    const hits = txt.split("\\n").filter((l) => l.includes("بامية") || l.includes("بسمة")).length;
    return JSON.stringify({ hits, sample: txt.slice(0, 300) });
  })()`);
  const suggHits = JSON.parse(sugg).hits;
  rec("4 · اقتراحات الصنف", newInv.ok && suggHits >= 2, 1200, `حقل: ${typed} · اقتراحات ظاهرة: ${suggHits}`);
  await page.shot("/tmp/gate-4-suggest.png");

  // 7) التنقّل على الست تابات
  await page.navigate("/");
  await page.waitFor(`document.body && document.body.innerText.includes("أرقام الشركة كلها")`, { timeout: 20000 });
  for (const tab of TABS) {
    const t0 = Date.now();
    const clicked = await page.clickText(tab, { exact: true });
    let landed = false;
    let path = "";
    for (let i = 0; i < 60; i++) {
      await sleep(50);
      path = await page.evalJs(`location.pathname`);
      if (path && path !== "/") {
        landed = true;
        break;
      }
      if (tab === "الرئيسية") {
        landed = true;
        break;
      }
    }
    const ms = Date.now() - t0;
    const alive = await page.evalJs(`!!document.body && document.body.innerText.length > 20`);
    rec(`7 · تاب ${tab}`, clicked !== "no-match" && landed && alive && ms < 1000, ms, `المسار: ${path || "/"} · ${clicked}`);
  }

  // 8) أخطاء الكونسول
  const errs = page.errors.filter((e) => !/favicon|net::ERR/.test(e));
  rec("8 · أخطاء الكونسول", errs.length === 0, 0, `${errs.length} خطأ`);
  for (const e of errs.slice(0, 8)) console.log("   ", e);

  console.log("\n== SUMMARY " + LABEL + " ==");
  console.log(JSON.stringify({ label: LABEL, verdict: results.every((r) => r.verdict === "PASS") ? "PASS" : "FAIL", results }, null, 1));
} finally {
  page.close();
  stack.stop();
}
