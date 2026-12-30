import { describe, expect, it } from "vitest";
import { allocatePaidToInvoices, paymentsOfInvoiceParty } from "./paid-allocation";
import { invoiceBalance } from "./accounting";
import { paidShownFor } from "./paid-shown";
import type { Invoice, Payment } from "./types";

/**
 * **السند المربوط بفاتورة مش بتاعت القايمة مايدفعش غيرها** (٣٠ ديسمبر ٢٠٢٦).
 *
 * مقاس: فاتورة آجل ٥٠٠ مدفوع منها ٣٠٠ · فاتورة شراء ٣٢٠ مدفوع ٠ · سند ١٠٠ مربوط بفاتورة الآجل.
 * فاتورة الشراء كانت بتطلع «مدفوع ١٠٠ / باقي ٢٢٠» والسند مش بتاعها.
 */
const inv = (o: Partial<Invoice>) =>
  ({ id: "x", number: "1", invoice_type: "credit_sale", party_id: "c1", party_name: "عميل", subtotal: 0, discount: 0, total: 0, paid_amount: 0, notes: null, stock_applied: true, created_at: "2026-12-01T10:00:00Z", ...o }) as Invoice;

const pay = (o: Partial<Payment>) =>
  ({ id: "p", party_type: "customer", party_id: "c1", party_name: "عميل", amount: 0, notes: null, method: "نقدي", reference: null, created_at: "2026-12-02T10:00:00Z", direction: "in", invoice_id: null, ...o }) as Payment;

describe("توزيع السندات على الفواتير", () => {
  it("سند مربوط بفاتورة برّه القايمة مايدخلش الحوض", () => {
    const purchase = inv({ id: "pu1", invoice_type: "purchase", party_id: "s1", total: 320, paid_amount: 0 });
    const foreign = pay({ id: "v1", party_id: "c1", amount: 100, invoice_id: "credit-elsewhere" });
    const map = allocatePaidToInvoices([purchase], [foreign]);
    expect(map.get("pu1") ?? 0).toBe(0);
  });

  it("سند على الحساب (invoice_id فاضي) بيتوزّع عادي", () => {
    const purchase = inv({ id: "pu1", invoice_type: "purchase", party_id: "s1", total: 320, paid_amount: 0 });
    const onAccount = pay({ id: "v2", party_id: "s1", party_type: "supplier", amount: 100, direction: "out" });
    const map = allocatePaidToInvoices([purchase], [onAccount]);
    expect(map.get("pu1")).toBe(100);
  });

  it("سند غير مربوط لطرف تاني مايدفعش فواتير مش بتاعته", () => {
    // مقاس: `invoice-balance-equal.test.ts` كان أحمر على ١٫٩٫٤٧٣ — فاتورة ١٠٠٠ لعميل، ومعاها سند
    // ٩٩٩ غير مربوط لعميل تاني في نفس القايمة ⇒ «الباقي» نزل صفر بدل ١٤١٣.
    const mine = inv({ id: "inv-1", party_id: "p1", total: 1000, paid_amount: 0 });
    const otherVoucher = pay({ id: "v-other", party_id: "p2", amount: 999 });
    const map = allocatePaidToInvoices([mine], [otherVoucher]);
    expect(map.get("inv-1") ?? 0).toBe(0);
  });

  it("سند مربوط بفاتورة اتمسحت بيرجع للحوض (مش يختفي)", () => {
    // الفاتورة المربوط بيها السند اتمسحت: لو السند اتشال من الحوض، الفلوس ما بتدفعش أي حاجة
    // و«الباقي» بيتضخّم. مربوط بفاتورة **موجودة** بس هو اللي بيتحسب في مكانه.
    const open = inv({ id: "inv-9", party_id: "p1", total: 1000, paid_amount: 0 });
    const orphan = pay({ id: "v-orphan", party_id: "p1", amount: 400, invoice_id: "deleted-invoice" });
    const map = allocatePaidToInvoices([open], [orphan]);
    expect(map.get("inv-9")).toBe(400);
  });

  it("سند مربوط بفاتورة جوه القايمة مش بيتحسب مرتين (مكانه linkedPaidToInvoice)", () => {
    const credit = inv({ id: "c1inv", total: 500, paid_amount: 300 });
    const linked = pay({ id: "v3", amount: 100, invoice_id: "c1inv" });
    const map = allocatePaidToInvoices([credit], [linked]);
    expect(map.get("c1inv") ?? 0).toBe(0);
  });
});

describe("سندات الفاتورة: طرفها بس", () => {
  it("بيرجّع سندات نفس الطرف ويستبعد سندات غيره", () => {
    const list = [pay({ id: "a", party_id: "c1" }), pay({ id: "b", party_id: "s9" })];
    expect(paymentsOfInvoiceParty({ party_id: "c1" }, list).map((p) => p.id)).toEqual(["a"]);
  });

  it("فاتورة نقدية بلا طرف: كل السندات زي ما هي", () => {
    const list = [pay({ id: "a", party_id: "c1" }), pay({ id: "b", party_id: null })];
    expect(paymentsOfInvoiceParty({ party_id: null }, list)).toHaveLength(2);
  });
});

/**
 * **استثناء مكتوب: المرتجع إشعار دائن — مالوش «مدفوع» ولا «باقي»** (قرار الوالد، ٣٠ ديسمبر ٢٠٢٦).
 *
 * مرتجع بيع ١٥٠ بيوري «إجمالي ١٥٠ · مدفوع ٠ · باقي ٠»، والكلام ده مقصود: المرتجع مش دين على حد
 * ولا فيه دفع، هو إشعار دائن بيرجع في حساب الطرف. اللي بيتحرك في الحساب هو **أثره** (البضاعة
 * الراجعة ناقص الكاش اللي اترد). أي قياس بيتعامل مع المرتجع كفاتورة عليها باقي هيعدّه عيب وهو مش عيب.
 */
describe("المرتجع: إشعار دائن بلا مدفوع ولا باقي", () => {
  it("مرتجع بيع: الباقي صفر مهما كان إجماليه", () => {
    const saleReturn = inv({ id: "r1", invoice_type: "sale_return", total: 150, paid_amount: 0, refund_cash: 0 } as Partial<Invoice>);
    const b = invoiceBalance(saleReturn, 0, [saleReturn], [], "customer");
    expect(b.remaining).toBe(0);
    expect(paidShownFor({ isReturn: true, total: 150, effect: b.effect, fallbackPaid: 0 })).toBe(0);
  });

  it("مرتجع شراء: الباقي صفر", () => {
    const purchaseReturn = inv({ id: "r2", invoice_type: "purchase_return", party_id: "s1", total: 200, paid_amount: 0 } as Partial<Invoice>);
    const b = invoiceBalance(purchaseReturn, 0, [purchaseReturn], [], "supplier");
    expect(b.remaining).toBe(0);
  });
});
