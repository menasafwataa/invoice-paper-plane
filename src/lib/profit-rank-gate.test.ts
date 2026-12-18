import { describe, expect, it, beforeEach } from "vitest";
import { profitRanking, profitRankingByCustomer } from "./profit-rank";
import { saveLicense } from "./license";
import type { Invoice, Product } from "./types";

/**
 * القفل جوه الدالة نفسها، مش على الشاشة بس.
 *
 * `profit-rank.tsx` كان مفتوح لأي حد يكتب اللينك، ومحدش كان هيلاحظ لو راوت جديد نسي القفل. الدالتين
 * دول مصدر كل رقم ربح، فبيقولوا `null` للمستخدم المجاني حتى لو شاشة نسيته.
 */

const line = {
  product_id: "p1",
  product_name: "شاي",
  unit: "قطعة",
  qty: 2,
  price: 50,
  total: 100,
  discount: 0,
  unit_cost: 30,
  unit_factor: 1,
} as never;

const inv = (o: Partial<Invoice> = {}) =>
  ({
    id: "i1",
    number: null,
    invoice_type: "cash_sale",
    party_id: "c1",
    party_name: "أحمد",
    party_phone: null,
    subtotal: 100,
    discount: 0,
    total: 100,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: "2026-01-05T10:00:00Z",
    invoice_items: [line],
    ...o,
  }) as unknown as Invoice;

const prod = (id: string, cost: number) => ({ id, cost_price: cost }) as unknown as Product;

describe("أرقام الربح مقفولة من جوه", () => {
  beforeEach(() => localStorage.clear());

  it("مستخدم مجاني: ترتيب الأصناف والعملايرجعوا null مش أرقام", () => {
    expect(profitRanking([inv()], [prod("p1", 30)], "all", null)).toBeNull();
    expect(profitRankingByCustomer([inv()], [prod("p1", 30)], "all", null)).toBeNull();
  });

  it("مستخدم مدفوع: نفس المدخلات بترجع الأرقام", () => {
    saveLicense({ code: "V2.201227525066.2099-12-31.TEST", expires: "2099-12-31", phone: "201227525066", device: "test" });
    const rank = profitRanking([inv()], [prod("p1", 30)], "all", null);
    expect(rank?.items[0]?.profit).toBe(40);
    const byCustomer = profitRankingByCustomer([inv()], [prod("p1", 30)], "all", null);
    // المهم هنا إن الأرقام بترجع للمدفوع (مش null)، مش قيمة بعينها — القيمة ليها اختباراتها.
    expect(byCustomer).not.toBeNull();
    expect(byCustomer?.customers.length).toBeGreaterThan(0);
    expect(typeof byCustomer?.customers[0]?.profit).toBe("number");
  });

  it("ترخيص منتهي ما بيفتحش الأرقام", () => {
    saveLicense({ code: "V2.201227525066.2020-01-01.TEST", expires: "2020-01-01", phone: "201227525066", device: "test" });
    expect(profitRanking([inv()], [prod("p1", 30)], "all", null)).toBeNull();
  });
});
