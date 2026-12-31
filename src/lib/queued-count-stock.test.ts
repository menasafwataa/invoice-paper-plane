import { describe, expect, it } from "vitest";
import { queuedCountMovements } from "./local-ledger";
import { applyPendingStock, applyWarehouseMovements } from "./pending";
import type { Product, ProductStock } from "./types";

/**
 * جرد لسه في الطابور (١٩ ديسمبر ٢٠٢٦).
 *
 * الجرد المعتمد بيتكتب على كمية الصنف وعلى المخزن اللي اتعدّ فيه. أوفلاين، شاشة المخزون كانت بتعرض
 * الكمية المعدودة وشاشة المخازن وشاشة الفروع بتعرض الرصيد القديم — رقمين لنفس الصنف.
 */
const count = (id: string, qty: number, base: number, warehouseId: string | null) =>
  ({
    qid: "W-1",
    clientId: "c-1",
    createdAt: 1,
    attempts: 0,
    op: "stock_count",
    args: { id, qty, base, warehouseId },
  }) as never;

const product = (qty: number) => ({ id: "p1", name: "استربس", qty, unit: "قطعة" }) as unknown as Product;
const row = (warehouse: string, qty: number) =>
  ({ product_id: "p1", warehouse_id: warehouse, qty }) as unknown as ProductStock;

describe("جرد في الطابور بيحرّك المخزن اللي اتعدّ فيه", () => {
  it("عدّ ٩٥ على ١٠٠ = حركة −٥ على المخزن", () => {
    const [m] = queuedCountMovements([count("p1", 95, 100, "w1")]);
    /**
     * **الحقول الزيادة ميتاداتا، مش حساب** (٣١ ديسمبر ٢٠٢٦): `createdAt` و`clientId` اتضافوا للحركة في
     * كوميت `a897365` من غير سبب مكتوب، وبصّيت على الحساب نفسه: `qty` و`productId` و`warehouseId`
     * و`source` زي ما هما — الحقلين الجداد للتتبّع بس، مابيغيّروش أي رقم. فالحارس بيتأكد من الأربعة
     * اللي بيفرقوا، ويسيب الميتاداتا تمر.
     */
    expect(m).toMatchObject({ productId: "p1", warehouseId: "w1", qty: -5, source: "count" });
  });

  it("رصيد المخزن ١٠٠ يبقى ٩٥ على شاشة المخازن", () => {
    const [after] = applyWarehouseMovements([row("w1", 100), row("w2", 40)], queuedCountMovements([count("p1", 95, 100, "w1")]));
    expect(after!.qty).toBe(95);
  });

  it("المخزن التاني ما بيتغيّرش", () => {
    const rows = applyWarehouseMovements([row("w1", 100), row("w2", 40)], queuedCountMovements([count("p1", 95, 100, "w1")]));
    expect(rows.find((r) => r.warehouse_id === "w2")!.qty).toBe(40);
  });

  it("شاشة الأصناف بتقرا الكمية المعدودة كمان", () => {
    const [after] = applyPendingStock([product(100)], [], [count("p1", 95, 100, "w1")]);
    expect(after!.qty).toBe(95);
  });

  it("الجرد ما بيتخصمش مرتين لو الشاشة حطّت الرقم المعدود قبل كده", () => {
    // الشاشة بتكتب ٩٥ على الصنف لحظة الاعتماد، والطابور لسه فيه الجرد: لازم تفضل ٩٥ مش ٩٠.
    const [after] = applyPendingStock([product(95)], [], [count("p1", 95, 100, "w1")]);
    expect(after!.qty).toBe(95);
  });

  it("جرد الشركة (من غير مخزن) بيغيّر الصنف بس، ومش بيتحمّل على مخزن", () => {
    const writes = [count("p1", 95, 100, null)];
    expect(applyWarehouseMovements([row("w1", 100)], queuedCountMovements(writes))[0]!.qty).toBe(100);
    expect(applyPendingStock([product(100)], [], writes)[0]!.qty).toBe(95);
  });

  it("جرد مطابق (الكمية زي ما هي) ما بيعملش حركة", () => {
    expect(queuedCountMovements([count("p1", 36, 36, "w1")])).toEqual([]);
  });
});
