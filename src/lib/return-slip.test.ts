import { describe, expect, it } from "vitest";
import type { InvoiceBalance } from "./accounting";
import { accountLines } from "./share";
import type { Invoice } from "./types";

const money = (n: number | string | null | undefined) =>
  (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const noSide = () => "";

const invoice = (over: Partial<Invoice> = {}) =>
  ({
    id: "inv-1",
    number: "RS-1",
    invoice_type: "sale_return",
    party_id: "c1",
    party_name: "ابناء ابو المكارم المزروه",
    subtotal: 95,
    discount: 0,
    total: 95,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: "2026-12-19T10:00:00Z",
    ...over,
  }) as unknown as Invoice;

// ورقة المرتجع من مراجعة ١ (١٩ ديسمبر ٢٠٢٦): رصيد سابق ١٥٠ · مرتجع ٩٥ · كاش رجع ٧٠ ← الباقي ١٢٥
const returnBalance: InvoiceBalance = { previous: 150, effect: -25, remaining: 0, current: 125 };

const labels = (lines: { label: string }[]) => lines.map((l) => l.label);

describe("ورقة المرتجع: الأرقام مش بتتناقض", () => {
  it("«الإجمالي» مش بيطلع على مرتجع — ١٥٠ + ٩٥ = ٢٤٥ كان بيكذّب «الباقي ١٢٥» على نفس الورقة", () => {
    const lines = accountLines(invoice({ refund_cash: 70 }), returnBalance, money, noSide);
    expect(labels(lines)).not.toContain("الإجمالي");
  });

  it("سطور المرتجع: السابق ١٥٠ · المرتجع ٩٥ · كاش رجع ٧٠ · الباقي ١٢٥", () => {
    const lines = accountLines(invoice({ refund_cash: 70 }), returnBalance, money, noSide);
    expect(labels(lines)).toEqual(["الحساب السابق", "إجمالي الفاتورة", "ردّ كاش", "الباقي"]);
    expect(lines.map((l) => l.value)).toEqual(["150", "95", "70", "125"]);
    expect(lines[lines.length - 1].strong).toBe(true);
  });

  it("مرتجع من غير كاش: مفيش سطر «كاش رجع» (٩٥ كلها على الحساب)", () => {
    const bal: InvoiceBalance = { previous: 150, effect: -95, remaining: 0, current: 55 };
    const lines = accountLines(invoice({ refund_cash: 0 }), bal, money, noSide);
    expect(labels(lines)).not.toContain("ردّ كاش");
    expect(lines[lines.length - 1]).toMatchObject({ label: "الباقي", value: "55" });
  });

  it("الفاتورة العادية زي ما هي: «الإجمالي» = السابق + الفاتورة", () => {
    const sale = invoice({ invoice_type: "credit_sale", total: 5000, subtotal: 5000 });
    const bal: InvoiceBalance = { previous: 10000, effect: 5000, remaining: 0, current: 15000 };
    const lines = accountLines(sale, bal, money, noSide);
    expect(labels(lines)).toEqual(["الحساب السابق", "إجمالي الفاتورة", "الإجمالي", "المدفوع", "الباقي"]);
    expect(lines[2].value).toBe("15,000");
  });
});
