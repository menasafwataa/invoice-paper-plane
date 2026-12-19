import { describe, expect, it } from "vitest";
import { buildReport } from "./accounting";
import type { Invoice, Product } from "./types";

/**
 * **الضريبة رقم واحد بمعنى واحد** (١٩ ديسمبر ٢٠٢٦): كانت داخلة في `sales` ومستبعدة من الربح
 * (`documentProfit`)، فنفس الـ٣٧٫٨ ليها معنيين في شاشتين. دلوقتي بتتجمّع في `tax` لوحدها، و`sales`
 * **ما اتغيّرش** (المستخدم دفعها فعلًا، والسطر اللي بيقول «صافي البيع» بيفضل صح)، والتقارير بتعرضها
 * في سطر «ضريبة محصّلة (مش دخل)».
 */
const now = new Date("2026-12-19T12:00:00+02:00");
const product = { id: "p1", name: "شاي", cost_price: 60, sale_price: 100, qty: 100, unit: "قطعة" } as unknown as Product;

const invoice = {
  id: "i1",
  invoice_type: "cash_sale",
  created_at: "2026-12-19T10:00:00+02:00",
  subtotal: 300,
  discount: 30,
  extra_total: 37.8,
  extra_charges: [{ name: "ضريبة 14%", amount: 37.8 }],
  total: 307.8,
  paid_amount: 307.8,
  party_name: "أحمد",
  invoice_items: [
    { id: "l1", invoice_id: "i1", product_id: "p1", product_name: "شاي", qty: 3, price: 100, discount: 0, unit_factor: 1, total: 300, unit_cost: 60 },
  ],
} as unknown as Invoice;

describe("الضريبة في تقرير المبيعات", () => {
  it("sales زي ما هو، والضريبة في خانة لوحدها", () => {
    const r = buildReport([invoice], [], [product], { kind: "all" }, now);
    expect(r.sales).toBe(307.8);
    expect(r.tax).toBe(37.8);
  });

  it("الربح الإجمالي مش بيحسب الضريبة دخل (٣٠٠ − ٣٠ − ١٨٠)", () => {
    const r = buildReport([invoice], [], [product], { kind: "all" }, now);
    // البنود ٣٠٠ − خصم ٣٠ − تكلفة ٣×٦٠ = ٩٠.
    expect(r.grossProfit).toBe(90);
  });

  it("فاتورة من غير ضريبة = صفر، مش رقم مخترع", () => {
    const plain = { ...invoice, id: "i2", extra_total: 0, extra_charges: [], total: 270, paid_amount: 270 } as unknown as Invoice;
    const r = buildReport([plain], [], [product], { kind: "all" }, now);
    expect(r.tax).toBe(0);
    expect(r.sales).toBe(270);
  });
});
