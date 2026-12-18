import { describe, expect, it } from "vitest";
import { expiringLines, expiryLabel, daysBetween } from "./expiry";
import type { Invoice } from "./types";

const inv = (over: Partial<Invoice>): Invoice =>
  ({
    id: "i1",
    number: "1",
    invoice_type: "purchase",
    party_id: "s1",
    party_name: "مورد أ",
    party_phone: null,
    subtotal: 0,
    discount: 0,
    total: 0,
    paid_amount: 0,
    notes: null,
    created_at: "2026-12-01T10:00:00+02:00",
    ...over,
  }) as Invoice;

const line = (over: Record<string, unknown>) =>
  ({ product_id: "p1", product_name: "جبنة", unit: "علبة", qty: 3, price: 10, total: 30, ...over }) as never;

describe("قرب ينتهي", () => {
  const today = "2026-12-18";

  it("بيطلع البنود اللي جوه المدى، والأقرب انتهاءً الأول", () => {
    const list = expiringLines(
      [
        inv({
          invoice_items: [
            line({ product_name: "لبن", expiry_date: "2027-01-10" }),
            line({ product_name: "جبنة", expiry_date: "2026-12-20" }),
            line({ product_name: "زبدة", expiry_date: "2026-12-17" }),
          ],
        }),
      ],
      30,
      today,
    );
    expect(list.map((l) => l.productName)).toEqual(["زبدة", "جبنة", "لبن"]);
    expect(list[0]?.daysLeft).toBe(-1);
  });

  it("البند اللي مالوش تاريخ ما بيدخلش — مفيش تاريخ مخترع", () => {
    const list = expiringLines([inv({ invoice_items: [line({ expiry_date: null })] })], 30, today);
    expect(list).toHaveLength(0);
  });

  it("فاتورة بيع بتتجاهل — تاريخ الانتهاء بيتدخل على الشراء", () => {
    const list = expiringLines(
      [inv({ invoice_type: "credit_sale", invoice_items: [line({ expiry_date: "2026-12-19" })] })],
      30,
      today,
    );
    expect(list).toHaveLength(0);
  });

  it("اللي بعيد عن المدى ما بيظهرش", () => {
    const list = expiringLines([inv({ invoice_items: [line({ expiry_date: "2027-06-01" })] })], 30, today);
    expect(list).toHaveLength(0);
  });

  it("المنتهي بيتقال بالعربي صح", () => {
    expect(expiryLabel(-5)).toBe("انتهى من 5 يوم");
    expect(expiryLabel(0)).toBe("بينتهي النهاردة");
    expect(expiryLabel(1)).toBe("بينتهي بكرة");
    expect(expiryLabel(12)).toBe("فاضل 12 يوم");
  });

  it("الأيام بتتحسب بالتاريخ مش بالساعات", () => {
    expect(daysBetween("2026-12-18", "2026-12-25")).toBe(7);
    expect(daysBetween("2026-12-18", "2026-12-18")).toBe(0);
    expect(daysBetween("2026-12-18", "2026-12-10")).toBe(-8);
  });
});
