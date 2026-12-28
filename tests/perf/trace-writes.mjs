/**
 * تتبّع كتابات المخزن: مين بيكتب أي مفتاح وبكام صف، وإمتى — على بناء 1.9.410 المبني.
 * السؤال: بعد فتح كشف الحساب، مين بيحط ٥٠٠ مكان `invoices` (١٠,٨٣٠)؟
 */
import { openBrowser, startStack } from "./gate-lib.mjs";
const stack = await startStack({ port: 8794, mockPort: 8902, debugPort: 9344, profile: "trace", profileDir: "/tmp/trace-profile" });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PARTY = process.argv[2] || "ddd46ac0-734b-5915-a567-07ae1ecf46e9";
try {
  // نسجّل كل كتابة على مخزن entries قبل أي تحميل.
  await page.S("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      try {
        window.__writes = [];
        const orig = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
          try {
            if (this.name === "entries") {
              const len = Array.isArray(value && value.data) ? value.data.length : (value && value.data ? 1 : 0);
              window.__writes.push({ k: String(key), len, t: Date.now() });
              if (window.__writes.length > 400) window.__writes.shift();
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
    const db = await new Promise((res, rej) => { const r = indexedDB.open("mandoob-offline"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const keys = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").getAllKeys(); r.onsuccess = () => res(r.result.map(String)); });
    const anyKey = keys.find((k) => k.includes("|"));
    if (!anyKey) return JSON.stringify({ error: "no keys" });
    const prefix = anyKey.slice(0, anyKey.lastIndexOf("|"));
    const put = (key, data) => new Promise((res, rej) => {
      const tx = db.transaction("entries", "readwrite");
      tx.objectStore("entries").put({ data, savedAt: Date.now() }, key);
      tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error);
    });
    const headers = b.invoices.map((i) => { const { invoice_items, ...rest } = i; return rest; });
    const scoped = ${JSON.stringify(process.env.SEED_SCOPED === "1")} ? prefix + ":owner" : prefix;
    await put(scoped + "|invoices", headers);
    await put(scoped + "|invoice_items", Array.isArray(b.invoice_items) ? b.invoice_items : []);
    await put(scoped + "|customers", b.customers || []);
    await put(scoped + "|payments", b.payments || []);
    return JSON.stringify({ prefix: scoped, invoices: headers.length, payments: (b.payments || []).length });
  })()`);
  console.log("SEED:", seed);

  const lens = () => page.evalJs(`(async () => {
    const db = await new Promise((res) => { const r = indexedDB.open("mandoob-offline"); r.onsuccess = () => res(r.result); });
    const keys = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").getAllKeys(); r.onsuccess = () => res(r.result.map(String)); });
    const out = {};
    for (const k of keys) {
      const name = k.slice(k.lastIndexOf("|") + 1);
      if (!/invoice|payment/.test(name)) continue;
      const v = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").get(k); r.onsuccess = () => res(r.result); });
      out[name] = Array.isArray(v && v.data) ? v.data.length : 0;
    }
    return JSON.stringify(out);
  })()`);

  await page.navigate("/");
  await sleep(4000);
  console.log("BEFORE:", await lens());
  await page.evalJs(`window.__writes = []`);

  await page.navigate(`/statement/customer/${PARTY}`, { waitMs: 1000 });
  await page.waitFor(`document.body && document.body.innerText.length > 80`, { timeout: 20000 });
  await sleep(12000);
  console.log("AFTER:", await lens());
  const writes = await page.evalJs(`JSON.stringify((window.__writes || []).filter((w) => /invoice|payment/.test(w.k)))`);
  console.log("WRITES:", writes);
  console.log("BODY:", (await page.bodyText()).replace(/\s+/g, " ").slice(0, 160));
} finally { page.close(); stack.stop(); }
