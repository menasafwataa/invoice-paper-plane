/** قياس: كام فاتورة عندها صف مستند مقابل إجمالي الفواتير — على الهارنس، مش استنتاج. */
import { openBrowser, startStack } from "./gate-lib.mjs";
const stack = await startStack({ port: 8793, mockPort: 8901, debugPort: 9343, profile: "docrows", profileDir: "/tmp/docrows-profile2" });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  await page.navigate("/");
  await page.waitFor(`document.body && document.body.innerText.length > 40`, { timeout: 25000 });
  await sleep(3000);

  const seed = await page.evalJs(`(async () => {
    const b = await (await window.__gateFetch("/backup.json")).json();
    const db = await new Promise((res, rej) => { const r = indexedDB.open("mandoob-offline"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const keys = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").getAllKeys(); r.onsuccess = () => res(r.result.map(String)); });
    const anyKey = keys.find((k) => k.includes("|"));
    if (!anyKey) return JSON.stringify({ error: "no keys at all", keys: [] });
    const prefix = anyKey.slice(0, anyKey.lastIndexOf("|"));
    const put = (key, data) => new Promise((res, rej) => {
      const tx = db.transaction("entries", "readwrite");
      tx.objectStore("entries").put({ data, savedAt: Date.now() }, key);
      tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error);
    });
    const headers = b.invoices.map((i) => { const { invoice_items, ...rest } = i; return rest; });
    const lines = Array.isArray(b.invoice_items) ? b.invoice_items : [];
    await put(prefix + "|invoices", headers);
    await put(prefix + "|invoice_items", lines);
    await put(prefix + "|invoices_recent:self", headers.slice(0, 50));
    return JSON.stringify({ invoices: headers.length, lines: lines.length, prefix, ids: headers.slice(0, 5).map((i) => i.id) });
  })()`);
  console.log("SEED:", seed);

  await page.navigate("/", { waitMs: 6000 });
  const before = await page.evalJs(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("mandoob-offline"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const keys = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").getAllKeys(); r.onsuccess = () => res(r.result.map(String)); });
    const doc = keys.filter((k) => /\\|invoice:/.test(k));
    const mirror = keys.find((k) => k.endsWith("|invoice_items"));
    let mirrorRows = 0;
    if (mirror) { const v = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").get(mirror); r.onsuccess = () => res(r.result); }); mirrorRows = Array.isArray(v?.data) ? v.data.length : 0; }
    const invKey = keys.find((k) => k.endsWith("|invoices"));
    let invRows = 0;
    if (invKey) { const v = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").get(invKey); r.onsuccess = () => res(r.result); }); invRows = Array.isArray(v?.data) ? v.data.length : 0; }
    const ids = invKey ? (await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").get(invKey); r.onsuccess = () => res(r.result); })).data.slice(0,5).map((i) => i.id) : [];
    return JSON.stringify({ docRows: doc.length, mirrorRows, invRows, ids });
  })()`);
  console.log("BEFORE:", before);

  const { ids } = JSON.parse(before);
  for (const id of ids) {
    await page.navigate(`/invoice/${id}`, { waitMs: 2500 });
  }
  const after = await page.evalJs(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("mandoob-offline"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const keys = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").getAllKeys(); r.onsuccess = () => res(r.result.map(String)); });
    const doc = keys.filter((k) => /\\|invoice:/.test(k));
    const mirror = keys.find((k) => k.endsWith("|invoice_items"));
    let mirrorRows = 0;
    if (mirror) { const v = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").get(mirror); r.onsuccess = () => res(r.result); }); mirrorRows = Array.isArray(v?.data) ? v.data.length : 0; }
    return JSON.stringify({ docRows: doc.length, mirrorRows });
  })()`);
  console.log("AFTER:", after);
  console.log("BODY:", (await page.bodyText()).replace(/\s+/g, " ").slice(0, 200));
} finally { page.close(); stack.stop(); }
