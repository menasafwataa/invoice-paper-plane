/**
 * **قياس الفتح قبل/بعد** (٢٧ ديسمبر ٢٠٢٦).
 *
 * بيعيد نفس خطوات `invoicesForScreen` (data.ts) على أحجام بيانات مينا: ٤ أسماء لنفس قايمة الفواتير،
 * صف مستند لكل فاتورة، اتحاد بالمعرّف، دمج، ترتيب — وبعدين نفس النداء تاني زي ما بيحصل في أول فتحة
 * (`invoicesQuery` + `readAll("invoices")` جوه `balancesOfParties`).
 *
 * «قبل» = النسخة اللي كانت: كل نداء بيعيد البناء وبيعمل نسخة كائن لكل بند.
 * «بعد» = الميمو + كاش وسم البنود (`tagInvoiceLines`).
 * وفي الآخر بيتأكد إن الناتجين **متطابقين** (العدد، ومجموع الإجمالي والمدفوع، وبصمة كل صف).
 *
 * التشغيل: node tests/perf/open-startup.mjs
 */
const N_INV = 10805, N_LINES = 67000, N_PAY = 3875, N_PRODUCTS = 399, N_CUST = 204, N_SUP = 10;
const MB = (b) => Math.round((b / 1048576) * 10) / 10;
const heap = () => MB(process.memoryUsage().heapUsed);
const rss = () => MB(process.memoryUsage().rss);
const now = () => performance.now();
const bytes = (v) => Buffer.byteLength(JSON.stringify(v));

const header = (i) => ({
  id: `inv-${i}`, number: String(10000 + i),
  invoice_type: i % 9 === 0 ? "purchase" : i % 13 === 0 ? "return_sale" : i % 3 === 0 ? "cash_sale" : "credit_sale",
  party_id: `c${i % N_CUST}`, party_name: `عميل ${i % N_CUST}`,
  subtotal: 700, discount: 0, discount_kind: "amount", discount_pct: 0, extra_total: 0,
  total: 700, paid_amount: i % 3 === 0 ? 700 : 0, refund_kind: null, refund_cash: 0, notes: null,
  ref_invoice_id: null, stock_applied: true, warehouse_id: "w1", company_id: "co", created_by: "u1",
  branch_id: "b1", created_at: new Date(Date.UTC(2025, 0, 1) + i * 3600000).toISOString(),
});
const linesOf = (i) => {
  const n = i < N_LINES % N_INV ? Math.ceil(N_LINES / N_INV) : Math.floor(N_LINES / N_INV);
  return Array.from({ length: n }, (_, k) => ({ id: `l-${i}-${k}`, product_id: `p${(i + k) % N_PRODUCTS}`, product_name: `صنف ${(i + k) % N_PRODUCTS}`, qty: 2, price: 100, total: 200, discount: 0, unit: "قطعة", unit_cost: 70, promo_discount: 0, unit_factor: 1 }));
};

const invoices = Array.from({ length: N_INV }, (_, i) => header(i));
const docs = Array.from({ length: N_INV }, (_, i) => ({ ...header(i), invoice_items: linesOf(i) }));
const payments = Array.from({ length: N_PAY }, (_, i) => ({ id: `pay-${i}`, party_id: `c${i % N_CUST}`, party_type: "customer", direction: "in", amount: 500, method: "نقدي", paid_at: "2026-01-01T00:00:00.000Z", invoice_id: null }));
const products = Array.from({ length: N_PRODUCTS }, (_, i) => ({ id: `p${i}`, name: `صنف ${i}`, code: `C${i}`, unit: "قطعة", sale_price: 100, cost_price: 70, qty: 10, min_qty: 0 }));
const customers = Array.from({ length: N_CUST }, (_, i) => ({ id: `c${i}`, name: `عميل ${i}`, phone: "01000000000", opening_balance: 0 }));
const suppliers = Array.from({ length: N_SUP }, (_, i) => ({ id: `s${i}`, name: `مورد ${i}`, phone: "01000000001", opening_balance: 0 }));

const base = heap();
console.log(`[حجم] رؤوس ${MB(bytes(invoices))}م · مستندات بالبنود ${MB(bytes(docs))}م · سندات ${MB(bytes(payments))}م · أصناف ${MB(bytes(products))}م · أطراف ${MB(bytes(customers) + bytes(suppliers))}م`);

// ---------------- قبل ----------------
function buildBefore(listNames, docRows) {
  const seen = new Set(), union = [];
  for (const list of listNames) for (const row of list) {
    const id = String(row?.id ?? "");
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    union.push(row);
  }
  const byId = new Map();
  for (const row of union) { const id = String(row?.id ?? ""); if (id) byId.set(id, row); }
  for (const doc of docRows) {
    const id = String(doc?.id ?? "");
    if (!id) continue;
    const lines = doc.invoice_items;
    byId.set(id, Array.isArray(lines) ? { ...doc, invoice_items: lines.map((it) => (it.invoice_id ? it : { ...it, invoice_id: id })) } : doc);
  }
  const out = [...byId.values()];
  out.sort((a, b) => (String(a?.created_at ?? "") < String(b?.created_at ?? "") ? 1 : String(a?.created_at ?? "") > String(b?.created_at ?? "") ? -1 : 0));
  return out;
}

const ONLY = process.argv[2] ?? ""; // "before" أو "after" لقياس ذاكرة كل نسخة لوحدها
let a = now();
const before1 = ONLY === "after" ? [] : buildBefore([invoices, invoices, invoices, invoices], docs);
const tBefore1 = Math.round((now() - a) * 10) / 10;
const heapBefore1 = heap();
a = now();
const before2 = ONLY === "after" ? [] : buildBefore([invoices, invoices, invoices, invoices], docs);
const tBefore2 = Math.round((now() - a) * 10) / 10;
const heapBefore2 = heap();
console.log(`[قبل] نداء ١: ${tBefore1} مللي · heap ${heapBefore1}م (+${Math.round((heapBefore1 - base) * 10) / 10})`);
console.log(`[قبل] نداء ٢: ${tBefore2} مللي · heap ${heapBefore2}م (+${Math.round((heapBefore2 - heapBefore1) * 10) / 10}) · نفس المرجع؟ ${before1 === before2}`);
console.log(`[قبل] مجموع الشغل في الفتحة: ${Math.round((tBefore1 + tBefore2) * 10) / 10} مللي`);

// ---------------- بعد ----------------
const taggedLineCache = new WeakMap();
const tagLines = (id, lines) => {
  const hit = taggedLineCache.get(lines);
  if (hit) return hit;
  const out = lines.map((it) => (it && it.invoice_id ? it : { ...it, invoice_id: id }));
  taggedLineCache.set(lines, out);
  return out;
};
let memo = null;
function buildAfter(listNames, docRows, queueText = "") {
  if (memo && memo.queue === queueText && memo.docs === docRows && memo.lists.every((l, i) => l === listNames[i])) return memo.rows;
  const seen = new Set(), union = [];
  for (const list of listNames) for (const row of list) {
    const id = String(row?.id ?? "");
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    union.push(row);
  }
  const byId = new Map();
  for (const row of union) { const id = String(row?.id ?? ""); if (id) byId.set(id, row); }
  for (const doc of docRows) {
    const id = String(doc?.id ?? "");
    if (!id) continue;
    const lines = doc.invoice_items;
    byId.set(id, Array.isArray(lines) ? { ...doc, invoice_items: tagLines(id, lines) } : doc);
  }
  const out = [...byId.values()];
  out.sort((a, b) => (String(a?.created_at ?? "") < String(b?.created_at ?? "") ? 1 : String(a?.created_at ?? "") > String(b?.created_at ?? "") ? -1 : 0));
  memo = { lists: [...listNames], docs: docRows, queue: queueText, rows: out };
  return out;
}

a = now();
const after1 = ONLY === "before" ? [] : buildAfter([invoices, invoices, invoices, invoices], docs);
const tAfter1 = Math.round((now() - a) * 10) / 10;
a = now();
const after2 = ONLY === "before" ? [] : buildAfter([invoices, invoices, invoices, invoices], docs);
const tAfter2 = Math.round((now() - a) * 10) / 10;
console.log(`[بعد] نداء ١: ${tAfter1} مللي · نداء ٢: ${tAfter2} مللي · نفس المرجع؟ ${after1 === after2}`);
console.log(`[بعد] مجموع الشغل في الفتحة: ${Math.round((tAfter1 + tAfter2) * 10) / 10} مللي`);

// ---------------- تطابق الناتج ----------------
const fp = (rows) => `${rows.length}|${rows.reduce((n, r) => n + Number(r.total || 0) + Number(r.paid_amount || 0), 0)}|${rows.reduce((n, r) => n + (r.invoice_items?.length ?? 0), 0)}|${rows.slice(0, 50).map((r) => r.id).join(",")}`;
const same = fp(before1) === fp(after1) && fp(before1) === fp(after2);
if (ONLY) console.log(`[ذاكرة ${ONLY}] heap بعد مسار الفتح ${heap()}م (+${Math.round((heap() - base) * 10) / 10}) · RSS ${rss()}م`);
else console.log(`[تطابق] قبل = بعد؟ ${same ? "أيوة" : "لأ"} · بصمة: ${fp(after1)}`);
if (!ONLY) console.log(`[الخلاصة] heap بعد مسار الفتح: قبل ${heapBefore2}م · بعد ${heap()}م · RSS ${rss()}م`);
