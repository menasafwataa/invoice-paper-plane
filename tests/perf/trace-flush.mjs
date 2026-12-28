/** تتبّع: مين بيكتب `invoices` بعد فتح كشف الحساب — بالاسم والطول والوقت، مع عيّنة كل ثانية. */
import { openBrowser, startStack } from "./gate-lib.mjs";
const stack = await startStack({ port: 8795, mockPort: 8903, debugPort: 9345, profile: "tracef", profileDir: "/tmp/tracef-profile" });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PARTY = "f93c371a-892b-5d6a-b091-bd45d408b7e8"; // شنودة ادور
try {
  await page.S("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      try {
        window.__writes = [];
        const orig = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
          try {
            if (this.name === "entries") {
              const d = value && value.data;
              window.__writes.push({ k: String(key), len: Array.isArray(d) ? d.length : (d ? 1 : 0), at: Date.now() });
              if (window.__writes.length > 600) window.__writes.shift();
            }
          } catch {}
          return orig.apply(this, arguments);
        };
      } catch {}
    })();`,
  });
  await page.navigate("/");
  await page.waitFor(`document.body && document.body.innerText.length > 40`, { timeout: 25000 });
  await sleep(2500);
  const seed = await page.evalJs(`(async () => {
    const b = await (await window.__gateFetch("/backup.json")).json();
    const db = await new Promise((res) => { const r = indexedDB.open("mandoob-offline"); r.onsuccess = () => res(r.result); });
    const keys = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").getAllKeys(); r.onsuccess = () => res(r.result.map(String)); });
    const anyKey = keys.find((k) => k.includes("|"));
    const prefix = anyKey.slice(0, anyKey.lastIndexOf("|"));
    const put = (key, data) => new Promise((res) => {
      const tx = db.transaction("entries", "readwrite");
      tx.objectStore("entries").put({ data, savedAt: Date.now() }, key);
      tx.oncomplete = () => res(true);
    });
    const headers = b.invoices.map((i) => { const { invoice_items, ...rest } = i; return rest; });
    await put(prefix + "|invoices", headers);
    await put(prefix + "|invoice_items", Array.isArray(b.invoice_items) ? b.invoice_items : []);
    await put(prefix + "|customers", b.customers || []);
    await put(prefix + "|payments", b.payments || []);
    return JSON.stringify({ prefix, invoices: headers.length, payments: (b.payments||[]).length });
  })()`);
  console.log("SEED:", seed);

  const sample = () => page.evalJs(`(async () => {
    const db = await new Promise((res) => { const r = indexedDB.open("mandoob-offline"); r.onsuccess = () => res(r.result); });
    const keys = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").getAllKeys(); r.onsuccess = () => res(r.result.map(String)); });
    const out = {};
    for (const k of keys) {
      const name = k.slice(k.lastIndexOf("|") + 1);
      if (!/^(invoices|payments|invoice_items)/.test(name)) continue;
      const v = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").get(k); r.onsuccess = () => res(r.result); });
      out[name] = Array.isArray(v && v.data) ? v.data.length : 0;
    }
    return JSON.stringify(out);
  })()`);

  await page.navigate("/");
  await sleep(4000);
  console.log("BEFORE:", await sample());
  await page.evalJs(`window.__writes = []`);
  await page.navigate(`/statement/customer/${PARTY}`, { waitMs: 1500 });
  for (let i = 1; i <= 10; i += 1) {
    await sleep(1000);
    console.log(`T+${i}s:`, await sample());
  }
  const w = await page.evalJs(`JSON.stringify((window.__writes || []).filter((x) => /invoices|payments|invoice_items/.test(x.k)).map((x) => x.k.split("|")[1] + "=" + x.len))`);
  console.log("WRITES:", w);
} finally { page.close(); stack.stop(); }
