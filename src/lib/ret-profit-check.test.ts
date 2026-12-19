import { describe, expect, it } from "vitest";
import { documentProfit } from "./accounting";
import type { Invoice } from "./types";
const inv = (patch: Partial<Invoice>): Invoice => ({ id: "x", invoice_type: "credit_sale", party_id: null, subtotal: 0, total: 0, discount: 0, paid_amount: 0, extra_charges: [], invoice_items: [], ...patch } as unknown as Invoice);
describe("ربح المرتجع والمصاريف الراجعة", () => {
  it("مرتجع كامل بترجّع التوصيل للعميل: الربح بينزل بقيمته", () => {
    const sale = inv({ id: "s", invoice_type: "credit_sale", total: 1100, extra_charges: [{ name: "توصيل", amount: 100 }], invoice_items: [{ product_id: "p", qty: 10, price: 100, total: 1000, unit_cost: 60 }] as never });
    const ret = inv({ id: "r", invoice_type: "sale_return", total: 1100, extra_charges: [{ name: "توصيل", amount: 100 }], invoice_items: [{ product_id: "p", qty: 10, price: 100, total: 1000, unit_cost: 60 }] as never });
    const pSale = documentProfit(sale);
    const pRet = documentProfit(ret, sale);
    // بيع ١٠٠٠ تكلفة ٦٠٠ + توصيل ١٠٠ ⇒ ربح ٥٠٠. مرتجع كامل ⇒ −٥٠٠ (البضاعة رجعت والتوصيل رجع).
    // المهم: المرتجع الكامل بيلغي ربح البيع بالحرف — مفيش ربح وهمي.
    expect(pRet.total).toBe(-pSale.total);
  });
});
