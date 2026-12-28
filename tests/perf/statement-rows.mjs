/** كام صف في الكشف وكام سند ظاهر: الترقيم (٥٠) ولا قطع؟ */
import { openBrowser, startStack } from "./gate-lib.mjs";
const stack = await startStack({ port: 8796, mockPort: 8904, debugPort: 9346, profile: "stmt", profileDir: "/tmp/stmt-profile" });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PARTY = process.argv[2] || "f93c371a-892b-5d6a-b091-bd45d408b7e8"; // شنودة ادور
try {
  await page.navigate("/");
  await page.waitFor(`document.body && document.body.innerText.length > 40`, { timeout: 25000 });
  await sleep(2500);
  const seed = await page.evalJs(`(async () => {
    const b = await (await window.__gateFetch("/backup.json")).json();
    const db = await new Promise((res) => { const r = indexedDB.open("mandoob-offline"); r.onsuccess = () => res(r.result); });
    const keys = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").getAllKeys(); r.onsuccess = () => res(r.result.map(String)); });
    const prefix = keys.find((k) => k.includes("|")).slice(0, keys.find((k) => k.includes("|")).lastIndexOf("|"));
    const put = (key, data) => new Promise((res) => { const tx = db.transaction("entries","readwrite"); tx.objectStore("entries").put({ data, savedAt: Date.now() }, key); tx.oncomplete = () => res(true); });
    const headers = b.invoices.map((i) => { const { invoice_items, ...rest } = i; return rest; });
    await put(prefix + "|invoices", headers);
    await put(prefix + "|invoice_items", Array.isArray(b.invoice_items) ? b.invoice_items : []);
    await put(prefix + "|customers", b.customers || []);
    await put(prefix + "|payments", b.payments || []);
    const partyPays = (b.payments || []).filter((p) => p.party_id === ${JSON.stringify(PARTY)}).length;
    const partyInvs = headers.filter((i) => i.party_id === ${JSON.stringify(PARTY)}).length;
    return JSON.stringify({ prefix, partyPays, partyInvs, allPays: (b.payments||[]).length });
  })()`);
  console.log("SEED:", seed);
  await page.navigate(`/statement/customer/${PARTY}`, { waitMs: 1000 });
  await page.waitFor(`document.body && document.body.innerText.length > 80`, { timeout: 20000 });
  await sleep(6000);
  const info = await page.evalJs(`(() => {
    const txt = document.body.innerText;
    const more = [...document.querySelectorAll("button")].map((b) => b.innerText.replace(/\\s+/g," ").trim()).find((s) => s.includes("عرض المزيد"));
    const rows = [...document.querySelectorAll("tbody tr")].length;
    const vouchers = [...document.querySelectorAll("tbody tr")].filter((r) => /سند|قبض|صرف/.test(r.innerText)).length;
    return JSON.stringify({ rows, vouchers, more: more || null, head: txt.split("\\n").slice(0, 6).join(" | ").slice(0, 200) });
  })()`);
  console.log("BEFORE_MORE:", info);
  const clicked = await page.clickText("عرض المزيد");
  await sleep(2500);
  const after = await page.evalJs(`(() => {
    const rows = [...document.querySelectorAll("tbody tr")].length;
    const vouchers = [...document.querySelectorAll("tbody tr")].filter((r) => /سند|قبض|صرف/.test(r.innerText)).length;
    const more = [...document.querySelectorAll("button")].map((b) => b.innerText.replace(/\\s+/g," ").trim()).find((s) => s.includes("عرض المزيد"));
    return JSON.stringify({ rows, vouchers, more: more || null });
  })()`);
  console.log("CLICK:", clicked, "AFTER_MORE:", after);
} finally { page.close(); stack.stop(); }
