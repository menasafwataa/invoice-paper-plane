import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { baseQtyOf, movementChain, movementWindow, pendingMovementRows, productMovements } from "./accounting";
import type { Invoice } from "./types";

/**
 * حركة الصنف بالوحدات — مثال مينا بالظبط (١٦ ديسمبر ٢٠٢٦): «صنف كان فيه ١٠، بعت منه ٦، هلاقي ٧».
 *
 * الحركة بتتسجل بالوحدة اللي اتباعت بيها، والرصيد بالوحدة الأساسية. أي جمع بين الاتنين من غير
 * معامل بيطلع رصيد مالوش معنى، والسطر لازم يقول الوحدة والمعامل والأثر.
 */
const sale = (qty: number, factor: number, unit = "كرتونة"): Invoice =>
  ({
    id: "inv1",
    number: 12,
    invoice_type: "credit_sale",
    party_name: "عميل",
    created_at: "2026-12-16T10:00:00.000Z",
    /**
     * **المستند المطبّق على الرصيد ما بيتعدّش تاني** (٢٨ ديسمبر): `stock_applied: true` معناها إن
     * `products.qty` شايل الحركة خلاص، فـ`productMovements` بتشيلها من الحساب. التست عايز يشوف
     * الحركة نفسها (الوحدة والمعامل والأثر)، فالمستند هنا **لسه ما اتطبّقش** وبيتنادى عليه بـ
     * `includeUnapplied = true` — نفس مسار الطابور اللي الحركة بتتحسب منه فعلًا.
     */
    stock_applied: false,
    invoice_items: [
      { product_id: "p1", product_name: "استربس اطياب", unit, qty, price: 100, total: qty * 100, unit_factor: factor },
    ],
  }) as unknown as Invoice;

describe("مثال مينا: ١٠ في المخزن، بيع ٦", () => {
  it("بيع ٦ كراتين معاملها ١٢: الرصيد ينزل ٧٢ (١٠ − ٧٢ = −٦٢)، والسطر يقول ٦ كرتونة × ١٢", () => {
    const moves = productMovements("p1", [sale(6, 12)], true);
    expect(moves).toHaveLength(1);
    expect(moves[0]!.outQty).toBe(6);
    expect(moves[0]!.unitFactor).toBe(12);
    expect(moves[0]!.unit).toBe("كرتونة");
    expect(baseQtyOf(moves[0]!, moves[0]!.outQty)).toBe(72);

    const chain = movementChain(-62, [], moves);
    expect(chain.opening).toBe(10);
    expect(chain.rows).toHaveLength(1);
    expect(chain.rows[0]!.after).toBe(-62);
  });

  it("بيع ٦ بالوحدة الأساسية (معامل ١): الرصيد ١٠ − ٦ = ٤", () => {
    const moves = productMovements("p1", [sale(6, 1, "قطعة")], true);
    const chain = movementChain(4, [], moves);
    expect(chain.opening).toBe(10);
    expect(chain.rows[0]!.after).toBe(4);
  });

  it("الشراء والمرتجع بنفس القاعدة: ٣ كراتين معامل ١٢ بتزيد ٣٦", () => {
    const buy = sale(3, 12);
    (buy as { invoice_type: string }).invoice_type = "purchase";
    const moves = productMovements("p1", [buy], true);
    expect(moves[0]!.inQty).toBe(3);
    expect(baseQtyOf(moves[0]!, moves[0]!.inQty)).toBe(36);
    expect(movementChain(46, [], moves).opening).toBe(10);
  });

  it("إجماليات الفترة (داخل/خارج) بالوحدة الأساسية مش بوحدة البيع", () => {
    const w = movementWindow(productMovements("p1", [sale(6, 12)], true), -62, null);
    expect(w.totalOut).toBe(72);
    expect(w.totalIn).toBe(0);
    expect(w.opening).toBe(10);
    expect(w.closing).toBe(-62);
  });

  it("سطر الطابور (فاتورة لسه ما اترفعتش) شايل نفس المعامل", () => {
    const rows = pendingMovementRows(
      "p1",
      [
        {
          id: "q1",
          invoice_type: "cash_sale",
          created_at: "2026-12-16T10:00:00.000Z",
          party_name: "عميل",
          invoice_items: [{ product_id: "p1", qty: 6, price: 100, total: 600, unit_factor: 12, unit: "كرتونة" }],
        },
      ],
      [],
      () => "المخزن",
    );
    expect(rows[0]!.unitFactor).toBe(12);
    expect(baseQtyOf(rows[0]!, rows[0]!.outQty)).toBe(72);
  });
});

describe("شاشة الحركة بتفتح أوفلاين من اللي على الجهاز", () => {
  it("productMovementsQuery بيرجع لمخزن الجهاز قبل ما يقول «محتاجة نت»", () => {
    const src = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
    const at = src.indexOf("export const productMovementsQuery");
    const body = src.slice(at, at + 1800);
    expect(body).toContain("invoicesWithLinesFromDevice(");
  });
});

describe("حارس مسار الخصم: ضرب في المعامل، مش قسمة", () => {
  it("local-ledger (اللي بيحدد حركة الجهاز) بيضرب في unit_factor وما بيقسمش عليه", () => {
    const src = readFileSync(resolve(process.cwd(), "src/lib/local-ledger.ts"), "utf8");
    expect(src).toContain("sign * Number(it.qty) * (Number(it.unit_factor) || 1)");
    const divisions = src.match(/\/\s*\(?\s*Number\([^)]*unit_factor/g) ?? [];
    expect(divisions).toEqual([]);
  });

  it("مفيش جمع للكميات من غير معامل في حساب الحركة", () => {
    const src = readFileSync(resolve(process.cwd(), "src/lib/accounting.ts"), "utf8");
    // كل مجموع داخل/خارج لازم يعدي من baseQtyOf
    const rawSums = src.match(/reduce\(\(s, m\) => s \+ m\.inQty/g) ?? [];
    expect(rawSums).toEqual([]);
  });
});
