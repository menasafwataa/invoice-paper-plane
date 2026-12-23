import { describe, expect, it } from "vitest";
import { accountLines } from "./share";

const money = (n: unknown) => String(n);
const side = () => "";

/**
 * **الورقة ما تقولش «الرصيد غير متاح» على رقم معروف** (٢٣ ديسمبر ٢٠٢٦، ٢٨٥).
 *
 * فاتورة نقدي ٣٣ ج.م مدفوعة بالكامل كانت تطبع «المدفوع — الرصيد غير متاح» و«الباقي ٠»، والعميل
 * بياخد ورقة بمعلومة ناقصة. المدفوع بيتقرا من صف الفاتورة نفسه (`paid_amount`) لما مفيش حساب طرف.
 */
describe("سطر «المدفوع» في الورقة", () => {
  it("المدفوع بيطلع رقم مش «الرصيد غير متاح»", () => {
    const invoice = { id: "i1", invoice_type: "sale", total: 33, paid_amount: 33, party_id: null, party_name: "نقدي", refund_cash: 0 } as never;
    const lines = accountLines(invoice, undefined, money as never, side as never);
    expect(lines.map((l) => [l.label, l.value])).toEqual([
      ["إجمالي الفاتورة", "33"],
      ["المدفوع", "33"],
      ["الباقي", "0"],
    ]);
    expect(JSON.stringify(lines)).not.toContain("الرصيد غير متاح");
  });
  it("الآجل بلا حساب: المدفوع 0 مش «غير متاح»", () => {
    const invoice = { id: "i2", invoice_type: "sale", total: 100, paid_amount: 0, party_id: null, party_name: "نقدي", refund_cash: 0 } as never;
    const lines = accountLines(invoice, undefined, money as never, side as never);
    expect(lines.map((l) => [l.label, l.value])).toEqual([
      ["إجمالي الفاتورة", "100"],
      ["المدفوع", "0"],
      ["الباقي", "100"],
    ]);
    expect(JSON.stringify(lines)).not.toContain("الرصيد غير متاح");
  });
});
