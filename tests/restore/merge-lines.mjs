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

const oldLines = Array.isArray(before.invoice_items) ? before.invoice_items : [];
const oldPays = Array.isArray(before.payments) ? before.payments : [];

const lines = withIds(oldLines);
const merged = new Map();
for (const row of [...(target.invoice_items ?? []), ...lines.rows]) {
  const id = String(row?.id ?? "");
  if (id) merged.set(id, row);
}
const mergedPays = new Map();
for (const row of [...(target.payments ?? []), ...oldPays]) {
  const id = String(row?.id ?? "");
  if (id) mergedPays.set(id, row);
}

const linesOut = [...merged.values()];
const paysOut = [...mergedPays.values()];
const orphanLines = linesOut.filter((r) => !invoiceIds.has(String(r?.invoice_id ?? "")));

/** كل صف في المصدر لازم يكون في الناتج. لو واحد ضاع، بنقف. */
const lost = lines.rows.filter((r) => !merged.has(String(r.id)));
const lostPays = oldPays.filter((r) => r?.id && !mergedPays.has(String(r.id)));

const report = {
  old: { invoices: (before.invoices ?? []).length, lines: oldLines.length, payments: oldPays.length },
  new: { invoices: (target.invoices ?? []).length, lines: (target.invoice_items ?? []).length, payments: (target.payments ?? []).length },
  out: { lines: linesOut.length, payments: paysOut.length },
  idsAssigned: lines.assigned,
  linesLost: lost.length,
  paymentsLost: lostPays.length,
  orphanLines: orphanLines.length,
  orphanInvoices: [...new Set(orphanLines.map((r) => String(r.invoice_id)))].length,
};

if (lost.length || lostPays.length) {
  console.error("REFUSED — rows would be lost", JSON.stringify(report));
  process.exit(1);
}

const output = {
  ...target,
  invoice_items: linesOut,
  payments: paysOut,
  _meta: {
    ...(target._meta ?? {}),
    merged_from: { file: oldPath, at: new Date().toISOString() },
    merge_report: report,
  },
};
writeFileSync(outPath, JSON.stringify(output));
console.log(JSON.stringify({ outPath, ...report }, null, 2));
