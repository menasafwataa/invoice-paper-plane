import { describe, expect, it } from "vitest";
import { marginPct, profitRankingByCustomer } from "./profit-rank";
import type { Invoice, Product } from "./types";
import { saveLicense } from "./license";

// الدالتين دول من التقارير المتقدمة (مدفوعة) والقفل جوه الدالة نفسها، فالاختبار بيدخل بترخيص ساري.
beforeEach(() => {
  saveLicense({ code: "V2.201227525066.2099-12-31.TEST", expires: "2099-12-31", phone: "201227525066", device: "test" });
});

/** الهامش وربح العميل: نفس قاعدة التكلفة اللي في تقرير الأرباح، مفيش قاعدة تانية. */
const p = (id: string, cost: number): Product => ({ id, name: id, unit: "قطعة", qty: 0, cost_price: cost, sale_price: cost * 2 } as unknown as Product);

const inv = (
  id: string,
  type: string,
  at: string,
  party: string,
  pid: string,
  qty: number,
  price: number,
  extra: { discount?: number; ref?: string } = {},
): Invoice =>
  ({
    id,
    number: Number(id.replace(/\D/g, "")),
    invoice_type: type,
    party_id: `party-${party}`,
    party_name: party,
    created_at: at,
    subtotal: qty * price,
    discount: extra.discount ?? 0,
    extra_total: 0,
    total: qty * price - (extra.discount ?? 0),
    paid_amount: 0,
    stock_applied: true,
    ref_invoice_id: extra.ref ?? null,
    invoice_items: [
      { id: `${id}-l`, product_id: pid, product_name: pid, unit: "قطعة", qty, price, total: qty * price, unit_factor: 1, unit_cost: 10 },
    ],
  }) as unknown as Invoice;

describe("الهامش", () => {
  it("نسبة من المبيعات", () => {
    expect(marginPct(25, 100)).toBe(25);
    expect(marginPct(-10, 100)).toBe(-10);
  });

  it("مفيش مبيعات = مش معروف، مش ٠٪", () => {
    expect(marginPct(0, 0)).toBeNull();
    expect(marginPct(50, 0)).toBeNull();
  });
});

describe("ربح كل عميل", () => {
  const products = [p("a", 10)];

  it("بيجمع على العميل: مبيعات وربح وهامش", () => {
    const r = profitRankingByCustomer(
      [inv("i1", "cash_sale", "2026-12-10T10:00:00Z", "أحمد", "a", 10, 20), inv("i2", "credit_sale", "2026-12-11T10:00:00Z", "أحمد", "a", 5, 20)],
      products,
      "all",
      null,
    )!;
    expect(r.customers).toHaveLength(1);
    expect(r.customers[0]!.name).toBe("أحمد");
    expect(r.customers[0]!.sales).toBe(300);
    expect(r.customers[0]!.profit).toBe(150);
    expect(r.customers[0]!.margin).toBe(50);
    expect(r.customers[0]!.invoices).toBe(2);
  });

  it("المرتجع بيقلّل من نفس العميل", () => {
    const r = profitRankingByCustomer(
      [
        inv("i1", "cash_sale", "2026-12-10T10:00:00Z", "أحمد", "a", 10, 20),
        inv("i2", "sale_return", "2026-12-11T10:00:00Z", "أحمد", "a", 2, 20, { ref: "i1" }),
      ],
      products,
      "all",
      null,
    )!;
    expect(r.customers[0]!.sales).toBe(160);
    expect(r.customers[0]!.profit).toBe(80);
    expect(r.customers[0]!.invoices).toBe(0);
  });

  it("الترتيب بالأعلى ربحاً", () => {
    const r = profitRankingByCustomer(
      [inv("i1", "cash_sale", "2026-12-10T10:00:00Z", "أحمد", "a", 5, 20), inv("i2", "cash_sale", "2026-12-10T10:00:00Z", "منى", "a", 20, 20)],
      products,
      "all",
      null,
    )!;
    expect(r.customers.map((c) => c.name)).toEqual(["منى", "أحمد"]);
  });

  it("فاتورة من غير أي تكلفة مسجّلة مش بتتحسب ومش بتخترع صفر", () => {
    // التكلفة بتتقرا من لقطة السطر (`unit_cost`) مش من كارت الصنف الحالي.
    const bare = inv("i1", "cash_sale", "2026-12-10T10:00:00Z", "أحمد", "a", 5, 20);
    bare.invoice_items![0]!.unit_cost = null;
    const r = profitRankingByCustomer([bare], [p("a", 0)], "all", null)!;
    expect(r.customers).toHaveLength(0);
    expect(r.skippedLines).toBe(1);
  });
});
