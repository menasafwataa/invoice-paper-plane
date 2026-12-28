/**
 * تحويل فاتورة آجلة إلى نقدية مدفوعة بالكامل — بطلب مينا، على ملف مدمج، مش على جهازه.
 *
 * نفس الحقول اللي بيكتبها التطبيق في البيع النقدي (من بياناته: `L-CS-*`): `paid_amount` = الإجمالي،
 * `paid_parts` = [{ method: "نقدي", amount }]، `payment_recorded: true`. **الرقم ما بيتغيّرش.**
 *
 *   node tests/restore/make-invoice-cash.mjs --file merged.json --id <invoiceId> --out merged.json
 */
import { readFileSync, writeFileSync } from "node:fs";

const arg = (n) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : null;
};
const file = arg("file");
const id = arg("id");
const out = arg("out") ?? file;
if (!file || !id) {
  console.error("usage: --file <merged.json> --id <invoiceId> [--out <file>]");
  process.exit(2);
}

const data = JSON.parse(readFileSync(file, "utf8"));
const inv = (data.invoices ?? []).find((i) => String(i?.id) === id);
if (!inv) {
  console.error(`REFUSED — invoice ${id} not in this file`);
  process.exit(1);
}

const before = {
  id: inv.id,
  number: inv.number,
  party_id: inv.party_id,
  invoice_type: inv.invoice_type,
  total: Number(inv.total) || 0,
  paid_amount: Number(inv.paid_amount) || 0,
  payment_recorded: inv.payment_recorded ?? null,
};
const total = Number(inv.total) || 0;
inv.invoice_type = "cash_sale";
inv.paid_amount = total;
inv.paid_parts = [{ method: "نقدي", amount: total, reference: null }];
inv.payment_recorded = true;
// الرقم ما يتغيّرش — بيتأكد تحت.

if (String(inv.number) !== String(before.number)) {
  console.error("REFUSED — the number changed");
  process.exit(1);
}

writeFileSync(out, JSON.stringify(data));
console.log(
  JSON.stringify(
    {
      out,
      invoice: {
        id: inv.id,
        number: inv.number,
        party_id: inv.party_id,
        before,
        after: {
          invoice_type: inv.invoice_type,
          total,
          paid_amount: Number(inv.paid_amount),
          paid_parts: inv.paid_parts,
          payment_recorded: inv.payment_recorded,
        },
      },
      // أثر الرصيد: الصف ده كان بيساهم بـ(total − paid) = total، وبقى صفر.
      balanceDelta: -total,
    },
    null,
    2,
  ),
);
