/** تكبير مخزن الجهاز ليقارب تليفون مينا: 10,805 مستند وكل واحد فيه بنود حقيقية. */
import { openBrowser, startStack } from "./gate-lib.mjs";
const stack = await startStack({ profile: "gate", profileDir: "/tmp/gate-profile" });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
try {
  await page.navigate("/");
  await page.waitFor(`document.body && document.body.innerText.length > 40`, { timeout: 25000 });
  const out = await page.evalJs(`(async () => {
    const b = await (await window.__gateFetch("/backup.json")).json();
    const prods = b.products;
    const invs = b.invoices;
    const real = Array.isArray(b.invoice_items) ? b.invoice_items : [];
    const byInv = new Map();
    for (const r of real) { if (!byInv.has(r.invoice_id)) byInv.set(r.invoice_id, []); byInv.get(r.invoice_id).push(r); }
    const lines = [];
    let seq = 0;
    for (const inv of invs) {
      const have = byInv.get(inv.id) || (Array.isArray(inv.invoice_items) ? inv.invoice_items : []);
      const want = 3 + (seq % 3); // 3..5 بند لكل فاتورة
      const use = have.length ? have : [];
      for (const l of use) lines.push({ ...l, invoice_id: inv.id, id: l.id || ("gl-" + (++seq)) });
      for (let k = use.length; k < want; k++) {
        const p = prods[(seq + k) % prods.length];
        const qty = 1 + ((seq + k) % 3);
        const price = Number(p.sale_price) || 100;
        lines.push({ id: "gl-" + (++seq), invoice_id: inv.id, product_id: p.id, product_name: p.name, unit: p.unit || "قطعة", qty, price, total: qty * price, unit_factor: 1, unit_cost: Number(p.cost_price) || 0, discount: 0 });
      }
    }
    const headers = invs.map((i) => { const { invoice_items, ...rest } = i; return rest; });
    const db = await new Promise((res, rej) => { const r = indexedDB.open("mandoob-offline"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const keys = await new Promise((res) => { const r = db.transaction("entries","readonly").objectStore("entries").getAllKeys(); r.onsuccess = () => res(r.result); });
    const invKey = keys.find((k) => String(k).endsWith("|invoices"));
    const itemsKey = keys.find((k) => String(k).endsWith("|invoice_items"));
    const put = (key, data) => new Promise((res, rej) => {
      const tx = db.transaction("entries", "readwrite");
      tx.objectStore("entries").put({ data, savedAt: Date.now() }, key);
      tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error);
    });
    await put(invKey, headers);
    await put(itemsKey, lines);
    const tx2 = db.transaction("entries", "readwrite");
    tx2.objectStore("entries").delete("local-db:ready:v1");
    await new Promise((r) => (tx2.oncomplete = r));
    return JSON.stringify({ invoices: headers.length, lines: lines.length, invKey: String(invKey), itemsKey: String(itemsKey) });
  })()`);
  console.log("BIGSEED:", out);
} finally { page.close(); stack.stop(); }
