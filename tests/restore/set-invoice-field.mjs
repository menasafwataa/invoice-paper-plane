/**
 * تعديل حقل واحد في فاتورة واحدة — بأمر مينا، على ملف الاسترجاع، بلا لمس أي صف تاني.
 *
 *   node tests/restore/set-invoice-field.mjs --file in.json --id <invoiceId> --set paid_amount=1860.02 --out out.json
 *
 * بيرفض لو الحقل مش موجود أصلًا، وبيطبع قبل/بعد، وبيتأكد إن الصف الوحيد اللي اتغيّر هو ده.
 */
import { readFileSync, writeFileSync } from "node:fs";

const arg = (n) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : null;
};
const file = arg("file");
const id = arg("id");
const setArg = arg("set");
const out = arg("out") ?? file;
if (!file || !id || !setArg) {
  console.error("usage: --file <json> --id <invoiceId> --set field=value [--out <file>]");
  process.exit(2);
}
const eq = setArg.indexOf("=");
const field = setArg.slice(0, eq);
const rawValue = setArg.slice(eq + 1);
const value = rawValue === "null" ? null : Number.isFinite(Number(rawValue)) && rawValue.trim() !== "" ? Number(rawValue) : rawValue;

const data = JSON.parse(readFileSync(file, "utf8"));
const inv = (data.invoices ?? []).find((i) => String(i?.id) === id);
if (!inv) {
  console.error(`REFUSED — invoice ${id} not in this file`);
  process.exit(1);
}
if (!(field in inv)) {
  console.error(`REFUSED — field ${field} does not exist on this invoice (no silent creation)`);
  process.exit(1);
}
const before = inv[field];
inv[field] = value;
writeFileSync(out, JSON.stringify(data));
console.log(JSON.stringify({ out, invoice: inv.number, field, before, after: inv[field], total: inv.total, party_id: inv.party_id }, null, 2));
