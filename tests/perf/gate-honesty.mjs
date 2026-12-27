/** أمانة الاسترجاع: اللي على الجهاز فعلاً (IndexedDB) بالأرقام. */
import { openBrowser, startStack } from "./gate-lib.mjs";
const stack = await startStack({ profile: "gate", profileDir: "/tmp/gate-profile" });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
try {
  await page.navigate("/");
  await page.waitFor(`document.body && document.body.innerText.includes("أرقام الشركة كلها")`, { timeout: 20000 });
  const out = await page.evalJs(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("mandoob-offline"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const stores = [...db.objectStoreNames];
    const store = stores.includes("entries") ? "entries" : stores[0];
    const all = await new Promise((res, rej) => { const r = db.transaction(store, "readonly").objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const keys = await new Promise((res, rej) => { const r = db.transaction(store, "readonly").objectStore(store).getAllKeys(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const byName = {};
    keys.forEach((k, i) => {
      const name = String(k).split("|").pop();
      const d = all[i] && all[i].data;
      byName[name] = { rows: Array.isArray(d) ? d.length : (d ? 1 : 0), data: Array.isArray(d) ? null : d };
    });
    const inv = (() => { const k = keys.findIndex((x) => String(x).endsWith("|invoices")); return k >= 0 ? all[k].data : null; })();
    const items = (() => { const k = keys.findIndex((x) => String(x).endsWith("|invoice_items")); return k >= 0 ? all[k].data : null; })();
    const invArr = Array.isArray(inv) ? inv : [];
    const inlineCount = invArr.filter((r) => Array.isArray(r && r.invoice_items) && r.invoice_items.length > 0).length;
    const itemArr = Array.isArray(items) ? items : [];
    const ids = new Set(itemArr.map((r) => r && r.invoice_id).filter(Boolean));
    const settings = byName.settings && byName.settings.data;
    return JSON.stringify({
      store, stores,
      mirrors: Object.fromEntries(Object.entries(byName).filter(([k]) => !k.startsWith("invoice:")).map(([k, v]) => [k, v.rows])),
      invoices: invArr.length, invoicesWithInlineLines: inlineCount,
      invoiceItemsRows: itemArr.length, invoicesWithSeparateLines: ids.size,
      settingsStoreName: settings ? (Array.isArray(settings) ? settings[0] && settings[0].store_name : settings.store_name) : "MISSING",
    });
  })()`);
  console.log("HONESTY:", out);
} finally { page.close(); stack.stop(); }
