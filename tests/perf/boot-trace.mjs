/**
 * **تتبّع الفتح من أول التحميل لأول محتوى** (٢٨ ديسمبر ٢٠٢٦).
 *
 * قياس بس: مفيش أي تعديل على البرنامج. بنحقن مراقبين قبل أي سطر من التطبيق:
 *  - `longtask`: كل مرة الخيط الرئيسي اتقفل، امتى وكام.
 *  - `paint`: أول رسم وأول محتوى (FCP).
 *  - `navigation`: متى وصل الرد ومتى الـDOM بقى تفاعلي.
 *  - مراقب DOM بيسجّل لحظة ظهور عنوان الرئيسية على الشاشة (أول محتوى).
 *  - علامات التطبيق نفسه من `open-trace:v1` (بتتفعّل بـ`?trace=open`).
 *
 * التشغيل: node tests/perf/boot-trace.mjs [--rate 8] [--runs 1] [--path "/?trace=open"]
 */
import { arg, openBrowser, sleep, startStack } from "./gate-lib.mjs";

const RATE = Number(arg("rate", "8"));
const RUNS = Number(arg("runs", "1"));
const PATH = arg("path", "/?trace=open");
const MARK = arg("mark", "أرقام الشركة كلها");
const PROFILE = arg("profile", "/tmp/gate-profile");

const INJECT = `(() => {
  const bt = { t0: performance.now(), longtasks: [], paints: [], nav: null, content: null, raf: [] };
  window.__bt = bt;
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) bt.longtasks.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) });
    }).observe({ type: "longtask", buffered: true });
  } catch (e) { bt.longtasksError = String(e); }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) bt.paints.push({ name: e.name, at: Math.round(e.startTime) });
    }).observe({ type: "paint", buffered: true });
  } catch (e) { bt.paintsError = String(e); }
  const grabNav = () => {
    const n = performance.getEntriesByType("navigation")[0];
    if (n) bt.nav = { responseEnd: Math.round(n.responseEnd), domInteractive: Math.round(n.domInteractive), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), transfer: n.transferSize || 0 };
  };
  grabNav();
  document.addEventListener("DOMContentLoaded", grabNav);
  window.addEventListener("load", grabNav);
  const needle = ${JSON.stringify(MARK)};
  let seen = false;
  const check = () => {
    if (seen) return;
    const t = document.body && document.body.innerText;
    if (t && t.includes(needle)) {
      seen = true;
      bt.content = Math.round(performance.now());
      bt.contentAtRaf = null;
      requestAnimationFrame(() => { bt.contentAtRaf = Math.round(performance.now()); });
    }
  };
  const start = () => {
    new MutationObserver(check).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    check();
  };
  if (document.documentElement) start(); else document.addEventListener("DOMContentLoaded", start);
  // أول عشر ثواني: عيّنة كل ١٠٠ مللي كنسخة احتياطية لو الـMutationObserver فاتته لحظة.
  let n = 0;
  const iv = setInterval(() => { check(); if (++n > 100 || seen) clearInterval(iv); }, 100);
  window.addEventListener("load", () => {
    const res = performance.getEntriesByType("resource");
    const js = res.filter((r) => r.name.endsWith(".js"));
    bt.resources = { count: res.length, jsCount: js.length, jsTransfer: js.reduce((a, r) => a + (r.transferSize || 0), 0), jsDecoded: js.reduce((a, r) => a + (r.decodedBodySize || 0), 0) };
  });
})();`;

const stack = await startStack({ profile: "gate", profileDir: PROFILE });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
try {
  await page.S("Emulation.setCPUThrottlingRate", { rate: RATE });
  await page.S("Page.addScriptToEvaluateOnNewDocument", { source: INJECT });
  for (let run = 1; run <= RUNS; run++) {
    await page.evalJs(`localStorage.removeItem("open-trace:v1")`).catch(() => 0);
    await page.S("Profiler.enable");
    await page.S("Profiler.setSamplingInterval", { interval: 200 });
    await page.S("Profiler.start");
    await page.navigate(PATH);
    const content = await page.waitFor(`!!(window.__bt && window.__bt.content)`, { timeout: 60000, poll: 25 });
    await sleep(2500);
    const bt = await page.evalJs(`window.__bt`);
    const marks = await page.evalJs(`localStorage.getItem("open-trace:v1")`);
    console.log(`\n===== RUN ${run} · CPU x${RATE} · ${PATH}`);
    console.log(`content=${bt?.content}ms raf=${bt?.contentAtRaf}ms nav=${JSON.stringify(bt?.nav)}`);
    console.log(`resources=${JSON.stringify(bt?.resources)}`);
    console.log(`paints=${JSON.stringify(bt?.paints)}`);
    const lt = bt?.longtasks ?? [];
    const total = lt.reduce((a, x) => a + x.dur, 0);
    console.log(`longtasks=${lt.length} total=${total}ms`);
    for (const t of lt) console.log(`   ${String(t.start).padStart(6)} → ${String(t.start + t.dur).padStart(6)}  ${t.dur}ms`);
    let parsed = [];
    try { parsed = JSON.parse(marks || "[]"); } catch {}
    console.log(`app marks (${parsed.length}):`);
    for (const m of parsed) console.log(`   ${String(m.ms).padStart(6)}  ${m.step}${m.extra ? " · " + m.extra : ""}`);
    // بروفايل المعالج: مين اللي قافل الخيط
    const prof = (await page.S("Profiler.stop")).profile;
    const self = new Map();
    const byId = new Map(prof.nodes.map((n) => [n.id, n]));
    let t = 0;
    for (let i = 0; i < prof.samples.length; i++) {
      const d = prof.timeDeltas[i] || 0;
      t += d;
      const n = byId.get(prof.samples[i]);
      if (!n) continue;
      const cf = n.callFrame;
      const url = (cf.url || "").replace("http://127.0.0.1:8791", "").split("/").pop() || "(native)";
      const key = `${cf.functionName || "(anon)"} @ ${url}`;
      self.set(key, (self.get(key) || 0) + d);
    }
    const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25);
    console.log(`cpu profile: ${Math.round(t / 1000)}ms sampled`);
    for (const [k, us] of top) console.log(`   ${String(Math.round(us / 1000)).padStart(5)}ms  ${k}`);
    if (!content.ok) console.log("   CONTENT_TIMEOUT body:", JSON.stringify((await page.bodyText()).replace(/\s+/g, " ").slice(0, 200)));
  }
  console.log("\nERRORS", page.errors.length);
  for (const e of page.errors.slice(0, 5)) console.log("  ", e);
} finally {
  page.close();
  stack.stop();
}
