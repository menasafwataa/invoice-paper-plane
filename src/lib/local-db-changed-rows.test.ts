import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { buildLocalDb, handleDbRequest, partyBalancesExactSql, insertPaymentRow } from "./local-db";
import type { Invoice, Party, Payment } from "./types";

/**
 * **تعديل سند وصل خلاص لازم يغيّر الرصيد** (٢٩ ديسمبر ٢٠٢٦).
 *
 * `voucher_delta` و`party_effect` أعمدة مخزّنة بتتحسب **وقت الكتابة**. و`applyDbWrite` كان بيحدّث
 * الصفوف **الناقصة بس** (`missingPayments`)، فالسند اللي موجود خلاص ما كانش بيتبسّ فيه — ورقم
 * `voucher_delta` القديم يفضل للأبد.
 *
 * الدليل من بيانات مينا: S-66693 اتعدّل ٧٬٥٨٣٫٧٣ ← ٩٬٠٧٦٫٢٨، والقايمة ناقصة **٦٬٠٤٩٫٨٢** بالظبط.
 *
 * اللي بنقيسه هنا: `changedPayments` بتلاقي الصف اللي عموده مش مطابق، و`upsertPayment` بيعيد حسابه،
 * والرصيد من القاعدة بيتحرك بالفرق.
 */

const at = "2026-12-28T10:00:00.000Z";

const supplier = { id: "s1", name: "سامي عبد الله", opening_balance: 0 } as unknown as Party;
const purchase = {
  id: "i1",
  number: "PU-60624",
  invoice_type: "purchase",
  party_id: "s1",
  party_name: "سامي عبد الله",
  subtotal: 12616,
  discount: 0,
  extra_total: 0,
  total: 12616,
  paid_amount: 0,
  created_at: at,
} as unknown as Invoice;

const voucher = (amount: number): Payment =>
  ({ id: "S-66693", party_id: "s1", party_type: "supplier", direction: "out", amount, method: "نقدي", paid_at: at, invoice_id: null }) as unknown as Payment;

describe("تعديل سند وصل: العمود المخزّن يتعاد حسابه", () => {
  it("السند المعدّل بيتلاقى في changedPayments، ورصيد المورد بيتحرك بالفرق", async () => {
    const db = await buildLocalDb({
      invoices: [purchase],
      invoice_items: [],
      customers: [],
      suppliers: [supplier],
      payments: [voucher(2937.27)],
      products: [],
    } as never);

    const before = partyBalancesExactSql(db).get("supplier:s1");
    expect(Math.round(Number(before) * 100) / 100).toBe(9678.73);

    // نفس اللي بيحصل في `applyDbWrite`: الصف موجود، فـ`missingPayments` ما بترجّعهوش.
    const missing = handleDbRequest(db, { kind: "missingPayments", ids: ["S-66693"] });
    expect(missing).toEqual({ ok: true, value: [] });

    // الجديد: العمود المخزّن مش مطابق للحساب من الصف الجاي.
    const changed = handleDbRequest(db, { kind: "changedPayments", rows: [voucher(4021.63) as never] });
    expect(changed).toEqual({ ok: true, value: ["S-66693"] });

    insertPaymentRow(db, voucher(4021.63), "s1");

    const after = partyBalancesExactSql(db).get("supplier:s1");
    expect(Math.round(Number(after) * 100) / 100).toBe(8594.37);
    // الفرق بالظبط = تعديل السند
    expect(Math.round((Number(before) - Number(after)) * 100) / 100).toBe(1084.36);

    // وبعد الكتابة، الصف بقى مطابق: مفيش كتابة تانية في كل دورة.
    const again = handleDbRequest(db, { kind: "changedPayments", rows: [voucher(4021.63) as never] });
    expect(again).toEqual({ ok: true, value: [] });
  });

  it("فاتورة اتعدّلت: changedInvoices بتلاقيها، و party_effect بيتعاد حسابه", async () => {
    const db = await buildLocalDb({
      invoices: [purchase],
      invoice_items: [],
      customers: [],
      suppliers: [supplier],
      payments: [],
      products: [],
    } as never);

    const before = partyBalancesExactSql(db).get("supplier:s1");
    const changed = handleDbRequest(db, {
      kind: "changedInvoices",
      rows: [{ ...purchase, total: 14000 } as never],
    });
    expect(changed).toEqual({ ok: true, value: ["i1"] });

    handleDbRequest(db, { kind: "upsertInvoice", row: { ...purchase, total: 14000 } as never, partyKey: "s1" });

    const after = partyBalancesExactSql(db).get("supplier:s1");
    expect(Math.round((Number(after) - Number(before)) * 100) / 100).toBe(1384);

    const again = handleDbRequest(db, { kind: "changedInvoices", rows: [{ ...purchase, total: 14000 } as never] });
    expect(again).toEqual({ ok: true, value: [] });
  });
});

/**
 * **حذف سند بيرجّع الرصيد — بالمسار الحقيقي** (٢٩ ديسمبر ٢٠٢٦).
 *
 * `local-db-write-through` بيحاول يمسح بكتابة قايمة فاضية، والقايمة الفاضية **مش حذف** في البرنامج
 * من ٢٨ ديسمبر: القص بالقايمة هو اللي مسح سندات حقيقية لما القايمة تكون جزئية. الحذف بقى بالمعرّف
 * (`notePaymentDeleted` → `payment:<id>` → `deletePayment`). التست ده بيقيس المسار الصح.
 */
describe("حذف سند: الرصيد بيرجع", () => {
  it("سند ٢٩٣٧٫٢٧ اتشال ⇒ رصيد المورد رجع ١٢٬٦١٦", async () => {
    const db = await buildLocalDb({
      invoices: [purchase],
      invoice_items: [],
      customers: [],
      suppliers: [supplier],
      payments: [voucher(2937.27)],
      products: [],
    } as never);

    const withVoucher = partyBalancesExactSql(db).get("supplier:s1");
    expect(Math.round(Number(withVoucher) * 100) / 100).toBe(9678.73);

    const removed = handleDbRequest(db, { kind: "deletePayment", id: "S-66693" });
    expect(removed).toEqual({ ok: true, value: true });

    const after = partyBalancesExactSql(db).get("supplier:s1");
    expect(Math.round(Number(after) * 100) / 100).toBe(12616);
  });
});
