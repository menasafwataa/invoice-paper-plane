import { openBrowser, sleep, startStack } from "./gate-lib.mjs";
const stack = await startStack({ profile: "gate", profileDir: "/tmp/gate-profile" });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
const setVal = (idx, v) => page.evalJs(`(() => {
  const ins = [...document.querySelectorAll("input")].filter(e => e.offsetParent !== null && e.type !== "date");
  const el = ins[${idx}]; if (!el) return "no-input-${idx}";
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setter.call(el, ${JSON.stringify(v)});
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return el.value;
})()`);
try {
  await page.navigate("/new-invoice");
  await page.waitFor(`document.body && document.body.innerText.includes("العميل")`, { timeout: 20000 });
  await sleep(2000);
  await page.clickText("بعدين", { exact: true });
  await sleep(400);
  console.log("CUST_TYPE", await setVal(0, "ياسر صلاح"));
  await sleep(1500);
  console.log("CUST_PICK", await page.clickText("ياسر صلاح الشادر"));
  await sleep(500);
  const addItem = async (name, qty, price) => {
    await setVal(1, name);
    await sleep(1400);
    const pick = await page.clickText(name);
    await sleep(400);
    await setVal(2, String(qty));
    await setVal(3, String(price));
    await sleep(200);
    await page.clickText("ضيف", { exact: true });
    await sleep(600);
    return pick;
  };
  console.log("ITEM1", await addItem("بامية فانا", 2, 160));
  console.log("ITEM2", await addItem("بسلة سادة", 1, 930));
  const before = await page.evalJs(`document.body.innerText`);
  console.log("TOTAL_LINE:", JSON.stringify((before.match(/الإجمالي[\\s\\S]{0,40}/) ?? [""])[0].replace(/\\s+/g, " ")));
  console.log("ROWS:", await page.evalJs(`document.body.innerText.split("\\n").filter(l => /قطعة/.test(l)).length`));
  await page.shot("/tmp/gate-step6-form.png");
  console.log("PAY_CLICK", await page.clickText("دفع", { exact: true }));
  await sleep(1500);
  const dlg = await page.evalJs(`document.body.innerText.slice(-400)`);
  console.log("PAY_DIALOG:", JSON.stringify(dlg.replace(/\s+/g, " ").slice(0, 260)));
  console.log("SAVE_CLICK", await page.clickText("حفظ", { exact: true }));
  const saved = await page.waitFor(`document.body.innerText.includes("تم حفظ الفاتورة") || location.pathname.startsWith("/invoice/")`, { timeout: 25000 });
  console.log("SAVED", saved.ok, saved.ms + "ms", await page.evalJs(`location.pathname`));
  const afterSave = await page.evalJs(`document.body.innerText.slice(0, 300)`);
  console.log("AFTER_SAVE:", JSON.stringify(afterSave.replace(/\\s+/g, " ").slice(0, 220)));
  await page.shot("/tmp/gate-step6-saved.png");
  // reload كامل
  await page.S("Page.reload", { ignoreCache: true });
  await sleep(3500);
  await page.navigate("/invoices");
  const list = await page.waitFor(`document.body && /\\d{4,}/.test(document.body.innerText) && !document.body.innerText.includes("جارٍ التحميل")`, { timeout: 25000 });
  const num = (await page.evalJs(`(document.body.innerText.match(/\\b(16\\d{3}|17\\d{3})\\b/) ?? [""])[0]`));
  console.log("LIST_AFTER_RELOAD", list.ok, list.ms + "ms", "top:", num);
  const href = await page.evalJs(`(document.querySelector('a[href*="/invoice/"]') ?? {}).getAttribute ? document.querySelector('a[href*="/invoice/"]').getAttribute('href') : ""`);
  console.log("TOP_HREF", href);
  if (href) {
    await page.navigate(href);
    const open = await page.waitFor(`document.body && document.body.innerText.includes("فاتورة")`, { timeout: 20000 });
    const txt = await page.evalJs(`document.body.innerText`);
    console.log("REOPEN", open.ok, open.ms + "ms", "missing_banner:", txt.includes("بنود الفاتورة مش على الجهاز"));
    console.log("LINES:", await page.evalJs(`document.body.innerText.split("\\n").filter((l) => /\\d+ (قطعة|كيلو|علبة|كرتونة|شكارة)/.test(l)).length`));
    console.log("HEAD:", JSON.stringify(txt.replace(/\\s+/g, " ").slice(0, 260)));
    await page.shot("/tmp/gate-step6-reopen.png");
  }
  console.log("ERRORS", page.errors.length);
} finally { page.close(); stack.stop(); }
