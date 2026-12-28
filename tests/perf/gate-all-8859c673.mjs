/** جدول الشاشات على التطبيق المفتوح: تنقّل جوّه البرنامج (زي المستخدم) + الزمن + الرام بعد GC. */
import { execSync } from "node:child_process";
import { openBrowser, sleep, startStack } from "./gate-lib.mjs";

const RATE = Number(process.env.RATE ?? "8");
const TAB_TARGETS = [
  ["الفواتير", "/invoices", `document.querySelectorAll('a[href*="/invoice/"]').length > 0`],
  ["المخزون", "/inventory", `document.body.innerText.length > 200`],
  ["الحسابات", "/accounts", `document.body.innerText.length > 200`],
  ["التقارير", "/reports", `document.body.innerText.length > 200`],
  ["الإعدادات", "/settings", `document.body.innerText.length > 200`],
  ["الرئيسية", "/", `document.body.innerText.includes("أرقام الشركة كلها")`],
];

const stack = await startStack({ profile: "gate", profileDir: "/tmp/gate-profile" });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
const snap = async () => {
  const m = await page.mem();
  // ذاكرة العملية الفعلية (RSS) لكل عمليات الـrenderer بتاعتنا: JS + WASM + DOM
  let rssKB = 0;
  try {
    const out = execSync("ps -eo rss=,args=", { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
    for (const line of out.split("\n")) {
      if (!line.includes(stack.profileDir) || !line.includes("--type=renderer")) continue;
      rssKB += Number(line.trim().split(/\s+/)[0]) || 0;
    }
  } catch {}
  return { ...m, rssMB: Math.round((rssKB / 1024) * 10) / 10 };
};
const rows = [];
const log = (name, ms, s, note) => {
  rows.push({ name, ms, ...s, note });
  console.log(`| ${name} | ${ms < 0 ? "FAIL" : ms + " مللي"} | **${s.rssMB}** (JS ${s.jsMB} + WASM ${s.wasmMB}) | ${s.nodes} | ${note || "-"} |`);
};
try {
  await page.navigate("/");
  await sleep(1200);
  await page.evalJs(`localStorage.removeItem("gate-idb-delay"); localStorage.removeItem("gate-stall"); localStorage.setItem("scope-v1:local-gate", JSON.stringify({ company_id: "bda1ee02-8e02-4c0e-8be1-ca7f261f094c", branch_id: "dd876212-a00d-4461-9b7c-d26ce51777db" }))`);
  await page.S("Performance.enable");
  await page.S("HeapProfiler.enable");
  await page.S("Emulation.setCPUThrottlingRate", { rate: RATE });
  const t0 = Date.now();
  await page.navigate("/");
  const home = await page.waitFor(`document.body && document.body.innerText.includes("أرقام الشركة كلها")`, { timeout: 30000 });
  console.log(`RATE x${RATE}`);
  console.log("| الشاشة | الزمن | ذاكرة العملية RSS بعد GC (ميجا) | العقد | ملاحظة |");
  console.log("|---|---|---|---|---|");
  log("فتح البرنامج (الرئيسية)", home.ok ? Date.now() - t0 : -1, await snap(), "بارد");
  for (const [name, path, marker] of TAB_TARGETS) {
    const t = Date.now();
    const clicked = await page.clickText(name, { exact: true });
    const ok = await page.waitFor(`location.pathname === "${path}" && (${marker})`, { timeout: 20000 });
    log(`→ ${name}`, ok.ok ? Date.now() - t : -1, await snap(), clicked);
  }
  // فاتورة محفوظة
  await page.clickText("الفواتير", { exact: true });
  await page.waitFor(`document.querySelectorAll('a[href*="/invoice/"]').length > 0`, { timeout: 20000 });
  const href = await page.evalJs(`document.querySelector('a[href*="/invoice/"]').getAttribute("href")`);
  let t = Date.now();
  await page.evalJs(`document.querySelector('a[href*="/invoice/"]').click()`);
  const doc = await page.waitFor(`location.pathname.startsWith("/invoice/") && document.body.innerText.includes("فاتورة")`, { timeout: 20000 });
  log("→ فاتورة محفوظة", doc.ok ? Date.now() - t : -1, await snap(), href);
  await sleep(1500);
  log("فاتورة محفوظة (بعد ما تقرأ)", 0, await snap(), await page.evalJs(`document.body.innerText.includes("بنود الفاتورة مش على الجهاز") ? "بلا بنود" : "ببنودها"`));
  await page.clickText("الرئيسية", { exact: true });
  await page.waitFor(`location.pathname === "/"`, { timeout: 15000 });
  t = Date.now();
  await page.clickText("فاتورة بيع", { exact: true });
  const nw = await page.waitFor(`location.pathname === "/new-invoice"`, { timeout: 20000 });
  log("→ فاتورة جديدة", nw.ok ? Date.now() - t : -1, await snap(), "");
  console.log(`SUMMARY rows=${rows.length} fail=${rows.filter((r) => r.ms < 0 || r.rssMB > 50 || r.totalMB > 50).length}`);
  console.log("JSON " + JSON.stringify({ rate: RATE, rows }));
} finally {
  page.close();
  stack.stop();
}
