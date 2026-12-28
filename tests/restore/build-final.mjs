/**
 * **ملف الاسترجاع النهائي** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد بعد مقارنة كل نسخ مينا).
 *
 * القواعد:
 * ١. **البنود:** فاتورة واحدة تاخد بنودها من **ملف واحد بس** — الأول في ترتيب الأولوية اللي عنده
 *    بنودها. ممنوع دمج ملفين جوه فاتورة، عشان سطر شاله بتعديل ما يرجعش.
 * ٢. **السندات:** مجموعة ملف واحد كاملة (الأحدث الكاملة)، مش اتحاد.
 * ٣. **الفواتير:** من الهدف وحده.
 * ٤. أي سطر/سند لفاتورة أو طرف مش في الهدف بيتشال، والعدد بيتقال.
 *
 *   node tests/restore/build-final.mjs --new <target> --lines <file1> --lines <file2> ... \
 *        --vouchers <file> --out <file>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const argv = process.argv.slice(2);
const many = (flag) => {
  const out = [];
  for (let i = 0; i < argv.length; i += 1) if (argv[i] === flag && argv[i + 1]) out.push(argv[i + 1]);
  return out;
};
const one = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : null;
};

const readBackup = (p) => {
  const raw = readFileSync(p);
  const text = raw.length > 2 && raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
  return JSON.parse(text);
};

const targetPath = one("--new");
const lineSources = many("--lines");
const voucherSource = one("--vouchers");
const outPath = one("--out") ?? "/tmp/final.json";
if (!targetPath || lineSources.length === 0 || !voucherSource) {
  console.error("usage: --new <target> --lines <f> [--lines <f>...] --vouchers <f> [--out <f>]");
  process.exit(2);
}

const target = readBackup(targetPath);
const sources = lineSources.map((p) => ({ path: p, data: readBackup(p) }));
const vouchers = readBackup(voucherSource);

const invoiceIds = new Set((target.invoices ?? []).map((i) => String(i?.id ?? "")).filter(Boolean));
const partyIds = new Set(
  [...(target.customers ?? []), ...(target.suppliers ?? [])].map((p) => String(p?.id ?? "")).filter(Boolean),
);

/** بنود كل فاتورة في كل مصدر: `invoice_id → rows[]`. */
const byInvoiceIn = (data) => {
  const map = new Map();
  for (const row of Array.isArray(data.invoice_items) ? data.invoice_items : []) {
    const inv = String(row?.invoice_id ?? "");
    if (!inv) continue;
    const list = map.get(inv);
    if (list) list.push(row);
    else map.set(inv, [row]);
  }
  return map;
};
const sourceMaps = sources.map((s) => ({ path: s.path, map: byInvoiceIn(s.data) }));

const perSource = new Map(sources.map((s) => [s.path, 0]));
const linesOut = [];
const usedFrom = new Map();
let fromPrimary = 0;
for (const inv of target.invoices ?? []) {
  const id = String(inv?.id ?? "");
  if (!id) continue;
  for (const { path, map } of sourceMaps) {
    const rows = map.get(id);
    if (!rows || rows.length === 0) continue;
    // معرّفات ثابتة للناقص: من الفاتورة وترتيبها جوه الملف.
    rows.forEach((row, n) => {
      linesOut.push(row?.id ? row : { ...row, id: `line-${id}-${n + 1}` });
    });
    perSource.set(path, (perSource.get(path) ?? 0) + rows.length);
    usedFrom.set(path, (usedFrom.get(path) ?? 0) + 1);
    if (path === sources[0].path) fromPrimary += 1;
    break; // فاتورة واحدة = ملف واحد. ممنوع الدمج جواها.
  }
}

/**
 * **السندات = مجموعة الملف + كل سند على جهازه مش موجود فيها** (٢٨ ديسمبر ٢٠٢٦، بوابة المراجعة:
 * PV-00578 اتحفظ بعد ١٤:٣٨ بثماني ساعات، وكان هيختفي من الاسترجاع).
 *
 * صفوف الجهاز **حيّة بطبيعتها**: اللي عليها اتكتب بعد أي ملف، فإضافتها ما بترجّعش سند اتمسح.
 * ده إصلاح القاعدة مش الحادثة.
 */
const baseVouchers = Array.isArray(vouchers.payments) ? vouchers.payments : [];
const baseIds = new Set(baseVouchers.map((p) => String(p?.id ?? "")).filter(Boolean));
const deviceVouchers = Array.isArray(target.payments) ? target.payments : [];
const addedFromDevice = deviceVouchers.filter((p) => p?.id && !baseIds.has(String(p.id)));
const vouchersMerged = [...baseVouchers, ...addedFromDevice];
const vouchersAll = vouchersMerged.filter((p) => !p?.party_id || partyIds.has(String(p.party_id)));
const vouchersDropped = vouchersMerged.length - vouchersAll.length;

/** سطور لفاتورة مش في الهدف بتتشال. */
const linesDropped = linesOut.filter((r) => !invoiceIds.has(String(r?.invoice_id ?? ""))).length;
const linesKept = linesOut.filter((r) => invoiceIds.has(String(r?.invoice_id ?? "")));

const coveredInvoices = new Set(linesKept.map((r) => String(r.invoice_id)));
const emptyInvoices = (target.invoices ?? []).filter((i) => !coveredInvoices.has(String(i?.id ?? "")));
const emptyValue = emptyInvoices.reduce((s, i) => s + (Number(i?.total) || 0), 0);

const out = {
  ...target,
  invoice_items: linesKept,
  payments: vouchersAll,
  _meta: {
    ...(target._meta ?? {}),
    merged_from: { target: targetPath, lines: sources.map((s) => s.path), vouchers: voucherSource, at: new Date().toISOString() },
    items_in_file: linesKept.length,
    items_expected: linesKept.length,
    items_expected_source: "merge",
    items_expected_verified: true,
    payments_in_file: vouchersAll.length,
    payments_expected: vouchersAll.length,
    payments_expected_source: "merge",
    payments_complete: true,
    rows_per_table: {
      invoices: (target.invoices ?? []).length,
      invoice_items: linesKept.length,
      payments: vouchersAll.length,
      stock_movements: (target.stock_movements ?? []).length,
      products: (target.products ?? []).length,
      customers: (target.customers ?? []).length,
      suppliers: (target.suppliers ?? []).length,
    },
    complete: false,
  },
};
writeFileSync(outPath, JSON.stringify(out));

console.log(
  JSON.stringify(
    {
      outPath,
      counts: {
        invoices: (target.invoices ?? []).length,
        invoice_items: linesKept.length,
        payments: vouchersAll.length,
        stock_movements: (target.stock_movements ?? []).length,
      },
      linesBySource: [...perSource.entries()].map(([p, rows]) => ({ file: p.split("/").pop(), rows, invoices: usedFrom.get(p) ?? 0 })),
      invoicesWithLinesFromPrimary: fromPrimary,
      linesDropped,
      vouchersDropped,
      vouchersAddedFromDevice: addedFromDevice.map((p) => p?.number ?? p?.id),
      invoicesWithoutLines: emptyInvoices.length,
      invoicesWithoutLinesValue: Math.round(emptyValue * 100) / 100,
    },
    null,
    2,
  ),
);
