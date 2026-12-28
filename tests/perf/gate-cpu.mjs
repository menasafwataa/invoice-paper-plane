/** بطء واقعي: خنق المعالج (CPU throttling) بدل تأخير استدعاءات IndexedDB. */
import { openBrowser, sleep, startStack } from "./gate-lib.mjs";
const RATES = (process.env.GATE_RATES ?? "1,4,8,20").split(",").map(Number);
const stack = await startStack({ profile: "gate", profileDir: "/tmp/gate-profile" });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
const banner = (t) => ["ناقصة", "مش كاملة", "البيانات لسه", "جرّب تاني", "مش على الجهاز", "بتتقرا"].filter((k) => t.includes(k)).join(" · ");
try {
  await page.navigate("/");
  await sleep(1200);
  await page.evalJs(`localStorage.removeItem("gate-idb-delay"); localStorage.setItem("scope-v1:local-gate", JSON.stringify({ company_id: "bda1ee02-8e02-4c0e-8be1-ca7f261f094c", branch_id: "dd876212-a00d-4461-9b7c-d26ce51777db" }))`);
  for (const rate of RATES) {
    await page.S("Emulation.setCPUThrottlingRate", { rate });
    const errBefore = page.errors.length;
    await page.navigate("/");
    await sleep(500);
    const home = await page.waitFor(`document.body && document.body.innerText.includes("أرقام الشركة كلها")`, { timeout: 25000 });
    const homeText = await page.evalJs(`document.body.innerText.slice(0, 260)`);
    await page.navigate("/invoices");
    const inv = await page.waitFor(`document.body && /\\b16\\d{3}\\b/.test(document.body.innerText) && !document.body.innerText.includes("جارٍ التحميل")`, { timeout: 30000 });
    const invText = await page.evalJs(`document.body.innerText.slice(0, 400)`);
    const rows = await page.evalJs(`document.querySelectorAll('a[href*="/invoice/"]').length`);
    const more = await page.evalJs(`document.body.innerText.includes("المزيد")`);
    const href = await page.evalJs(`(document.querySelector('a[href*="/invoice/"]') || {}).getAttribute ? document.querySelector('a[href*="/invoice/"]').getAttribute("href") : ""`);
    let docOk = false, docMs = 0, docText = "";
    if (href) {
      await page.navigate(href);
      const d = await page.waitFor(`document.body && (document.body.innerText.includes("فاتورة") || document.body.innerText.includes("جرّب"))`, { timeout: 30000 });
      await sleep(2000);
      docText = await page.evalJs(`document.body.innerText.slice(0, 260)`);
      docOk = d.ok; docMs = d.ms;
    }
    console.log(`CPU x${rate} errs=+${page.errors.length - errBefore} · home=${home.ok}/${home.ms}ms [${banner(homeText) || "-"}] · list=${inv.ok}/${inv.ms}ms rows=${rows} more=${more} [${banner(invText) || "-"}] · doc=${docOk}/${docMs}ms [${banner(docText) || "-"}]`);
    if (!home.ok) console.log("   HOME_TEXT:", JSON.stringify(homeText.replace(/\s+/g, " ").slice(0, 160)));
  }
  await page.S("Emulation.setCPUThrottlingRate", { rate: 1 });
  console.log("ERRORS_TOTAL", page.errors.length);
  for (const e of page.errors.slice(0, 3)) console.log("EXC:", e);
} finally { page.close(); stack.stop(); }
