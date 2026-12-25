import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { seedHeaderFromInvoice, seedItemsFromInvoice } from "./edit-seed";
import type { Invoice } from "./types";

/**
 * حارس «التعديل يفتح بالبيانات» (٢٠ ديسمبر ٢٠٢٦، مينا: «بشوف الفواتير والحساب تمام، وأجي أعمل تعديل
 * تظهر لي فاتورة فاضية»).
 *
 * الشاشة كانت بتبني الفورم من `editing` في الـuseState الأول بس؛ والفاتورة في الوضع المحلي بتوصل بعد
 * الرندر الأول، فالفورم يفضل فاضي على فاتورة حقيقية.
 */
const freeze = () => 10;

const invoice = (type: Invoice["invoice_type"], paid: number) =>
  ({
    id: `inv-${type}`,
    number: "10752",
    invoice_type: type,
    party_id: "party-1",
    party_name: "عميل تجريبي ١",
    total: 1055,
    paid_amount: paid,
    notes: "ملاحظة",
    created_at: "2026-12-20T08:00:00.000Z",
    invoice_items: [
      { id: "l1", product_id: "p1", product_name: "كرتونة", unit: "قطعة", qty: 2, price: 500, discount: 0, unit_factor: 1, total: 1000 },
      { id: "l2", product_id: "p2", product_name: "شريط", unit: "قطعة", qty: 5, price: 11, discount: 0, unit_factor: 1, total: 55 },
    ],
  }) as unknown as Invoice;

describe("بذرة التعديل لكل نوع فاتورة", () => {
  for (const [label, type, paid] of [
    ["نقدي", "cash_sale", 1055],
    ["آجل", "credit_sale", 0],
    ["شراء", "purchase", 0],
  ] as const) {
    it(`${label}: العميل والبنود والإجمالي`, () => {
      const inv = invoice(type, paid);
      const header = seedHeaderFromInvoice(inv);
      const items = seedItemsFromInvoice(inv, freeze);
      expect(header.partyName).toBe("عميل تجريبي ١");
      expect(header.partyId).toBe("party-1");
      expect(items).toHaveLength(2);
      expect(items.reduce((s, i) => s + i.total, 0)).toBe(1055);
      expect(items[0]!.product_name).toBe("كرتونة");
    });
  }

  it("فاتورة من غير بنودها: البذرة فاضية (والحفظ مقفول في الشاشة)", () => {
    const bare = { ...invoice("cash_sale", 1055), invoice_items: [] } as unknown as Invoice;
    expect(seedItemsFromInvoice(bare, freeze)).toHaveLength(0);
    expect(seedHeaderFromInvoice(bare).partyName).toBe("عميل تجريبي ١");
  });
});

describe("الشاشة بتعيد بناء الفورم لما الفاتورة توصل", () => {
  const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

  it("فيه effect بيفتح الفاتورة المتأخرة ويحط البنود والعميل", () => {
    expect(src).toContain("const filledFromEdit = useRef(!edit || Boolean(editing));");
    expect(src).toContain("setItems(seedItemsFromInvoice(editing, freezeCost));");
    expect(src).toContain("setPartyName(seed.partyName);");
    expect(src).toContain("setPartyId(seed.partyId);");
  });

  it("وما بيدهسش شغل المستخدم", () => {
    expect(src).toContain("if (itemsNow.current.length > 0) return; // هو كتب بنود بإيده");
  });

  it("وبيستخدم نفس بذرة الـinitializer", () => {
    expect(src).toContain("if (editing) return seedItemsFromInvoice(editing, freezeCost);");
  });
});
