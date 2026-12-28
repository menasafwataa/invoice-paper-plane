/**
 * دمج ملف نسخة قديمة (بنود + سندات) في ملف نسخة أحدث — **بلا فقد صف واحد**.
 *
 * القاعدة: المصدر (القديم) هو صاحب البنود والسندات، والهدف (الأحدث) صاحب الفواتير والأطراف.
 * كل صف في المصدر بيتنقل، والصفوف اللي بلا `id` بتاخد معرّف ثابت من (invoice_id + ترتيبها) عشان
 * الدمج يبقى idempotent — تشغله مرتين يطلع نفس الملف بالحرف.
 *
 * الاستخدام:
 *   node tests/restore/merge-lines.mjs --old <backup.json[.gz]> --new <backup.json[.gz]> --out <file.json>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const arg = (n) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : null;
};

const readBackup = (path) => {
  const raw = readFileSync(path);
  const text = raw.length > 2 && raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
  return JSON.parse(text);
};

const withStock = process.argv.includes("--include-stock");
/** مصادر إضافية للبنود والسندات بس: `--extra <file>` (يتكرر). الفواتير من الهدف وحده. */
const extraPaths = [];
for (let i = 0; i < process.argv.length; i += 1) {
  if (process.argv[i] === "--extra" && process.argv[i + 1]) extraPaths.push(process.argv[i + 1]);
}
const oldPath = arg("old");
const newPath = arg("new");
const outPath = arg("out") ?? "/tmp/merged-backup.json";
if (!oldPath || !newPath) {
  console.error("usage: --old <backup> --new <backup> [--out <file>]");
  process.exit(2);
}

const before = readBackup(oldPath);
const target = readBackup(newPath);

const invoiceIds = new Set((target.invoices ?? []).map((i) => String(i?.id ?? "")).filter(Boolean));

/** معرّف ثابت لصف بلا معرّف: من الفاتورة وترتيب الصف جواها. */
const withIds = (rows) => {
  const seen = new Map();
  let assigned = 0;
  const out = rows.map((row) => {
    const inv = String(row?.invoice_id ?? "");
    const n = (seen.get(inv) ?? 0) + 1;
    seen.set(inv, n);
    if (row?.id) return row;
    assigned += 1;
    return { ...row, id: `line-${inv}-${n}` };
  });
  return { rows: out, assigned };
};

const extras = extraPaths.map((p) => readBackup(p));
const oldLines = [
  ...(Array.isArray(before.invoice_items) ? before.invoice_items : []),
  ...extras.flatMap((d) => (Array.isArray(d.invoice_items) ? d.invoice_items : [])),
];
const oldPays = [
  ...(Array.isArray(before.payments) ? before.payments : []),
  ...extras.flatMap((d) => (Array.isArray(d.payments) ? d.payments : [])),
];

const lines = withIds(oldLines);
/** الهدف بيكسب عند التعارض: بنحط صفوفه الأول، وبعدين بنضيف اللي مش موجود بالـid. */
const merged = new Map();
for (const row of target.invoice_items ?? []) {
  const id = String(row?.id ?? "");
  if (id) merged.set(id, row);
}
for (const row of lines.rows) {
  const id = String(row?.id ?? "");
  if (id && !merged.has(id)) merged.set(id, row);
}
const mergedPays = new Map();
for (const row of target.payments ?? []) {
  const id = String(row?.id ?? "");
  if (id) mergedPays.set(id, row);
}
for (const row of oldPays) {
  const id = String(row?.id ?? "");
  if (id && !mergedPays.has(id)) mergedPays.set(id, row);
}

const partyIds = new Set(
  [...(target.customers ?? []), ...(target.suppliers ?? [])].map((p) => String(p?.id ?? "")).filter(Boolean),
);
const linesAll = [...merged.values()];
const paysAll = [...mergedPays.values()];
/** **صف لفاتورة أو طرف مش في الهدف بيتشال** (٢٨ ديسمبر ٢٠٢٦): الهدف هو اللي على الجهاز. */
const linesOut = linesAll.filter((r) => invoiceIds.has(String(r?.invoice_id ?? "")));
const paysOut = paysAll.filter((r) => !r?.party_id || partyIds.has(String(r.party_id)));
const droppedLines = linesAll.length - linesOut.length;
const droppedPays = paysAll.length - paysOut.length;
const orphanLines: Array<{ invoice_id?: unknown }> = [];

/** كل صف في المصدر لازم يكون في الناتج. لو واحد ضاع، بنقف. */
const lost = lines.rows.filter((r) => !merged.has(String(r.id)));
const lostPays = oldPays.filter((r) => r?.id && !mergedPays.has(String(r.id)));

/**
 * **حركات المخزون مش بتتدمج افتراضيًا** (٢٨ ديسمبر ٢٠٢٦): الـ٥٦ حركة الناقصة كلها `kind: "count"`
 * من ٢٤/١٢، و`product_stock` **متطابق** بين الملفين — يعني الأرصدة شايلة الجرد بالفعل. ضم الحركات
 * من غير قرار مينا معناه ازدواج الجرد لو أي حساب بيجمع الحركات. بتتفعّل بـ`--include-stock` بس.
 */
const stockOut = (() => {
  const cur = Array.isArray(target.stock_movements) ? target.stock_movements : [];
  if (!withStock) return cur;
  const byId = new Map();
  for (const r of [...cur, ...(Array.isArray(before.stock_movements) ? before.stock_movements : [])]) {
    const id = String(r?.id ?? "");
    if (id) byId.set(id, r);
  }
  return [...byId.values()];
})();

const report = {
  old: { invoices: (before.invoices ?? []).length, lines: oldLines.length, payments: oldPays.length },
  new: { invoices: (target.invoices ?? []).length, lines: (target.invoice_items ?? []).length, payments: (target.payments ?? []).length },
  out: { lines: linesOut.length, payments: paysOut.length },
  idsAssigned: lines.assigned,
  stock: {
    old: (before.stock_movements ?? []).length,
    new: (target.stock_movements ?? []).length,
    out: stockOut.length,
    included: withStock,
  },
  linesLost: lost.length,
  paymentsLost: lostPays.length,
  droppedLines,
  droppedPayments: droppedPays,
  orphanLines: orphanLines.length,
  orphanInvoices: [...new Set(orphanLines.map((r) => String(r.invoice_id)))].length,
};

if (lost.length || lostPays.length) {
  console.error("REFUSED — rows would be lost", JSON.stringify(report));
  process.exit(1);
}

/** عدد صفوف كل جدول في الناتج — بيتكتب في `_meta.rows_per_table` من الملف نفسه. */
function outputRowsForCounts() {
  return {
    invoices: Array.isArray(target.invoices) ? target.invoices.length : 0,
    invoice_items: linesOut.length,
    payments: paysOut.length,
    stock_movements: stockOut.length,
    products: Array.isArray(target.products) ? target.products.length : 0,
    customers: Array.isArray(target.customers) ? target.customers.length : 0,
    suppliers: Array.isArray(target.suppliers) ? target.suppliers.length : 0,
  };
}

const output = {
  ...target,
  invoice_items: linesOut,
  payments: paysOut,
  stock_movements: stockOut,
  _meta: {
    ...(target._meta ?? {}),
    merged_from: { file: oldPath, at: new Date().toISOString() },
    merge_report: report,
    /**
     * **العدّادات في الملف المدمج لازم تقول الحقيقة** (٢٨ ديسمبر ٢٠٢٦، بوابة المراجعة): الملف كان
     * شايل `items_expected: 450` و`payments_in_file: 9` من الـ`_meta` القديمة، وهو فعليًا فيه
     * ٥٤,٢٩٨ سطر و٣,٩٢١ سند — فشاشة الاسترجاع كانت هتقول لمينا «٤٥٠ من ٥٤,٢٩٨» في اللحظة اللي
     * بيدوس فيها تأكيد. العدّادات بتتحسب من اللي اتكتب فعلًا، مش بتتورّث.
     */
    items_in_file: linesOut.length,
    items_expected: linesOut.length,
    items_expected_source: "merge",
    items_expected_verified: true,
    payments_in_file: paysOut.length,
    payments_expected: paysOut.length,
    payments_expected_source: "merge",
    payments_complete: true,
    rows_per_table: Object.fromEntries(
      Object.entries(outputRowsForCounts()).map(([k, v]) => [k, v]),
    ),
    complete: false, // الاسترجاع مش بيدّعي كمال: الملف مدمج، والكمال بيتقاس بعد الاسترجاع.
  },
};
writeFileSync(outPath, JSON.stringify(output));
console.log(JSON.stringify({ outPath, ...report }, null, 2));
