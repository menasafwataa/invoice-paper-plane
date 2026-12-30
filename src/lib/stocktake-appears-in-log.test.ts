import { describe, expect, it } from "vitest";
import { pendingAsStockMovements } from "./pending";

/**
 * **الجرد سطر في السلسلة، مش تعديل على الافتتاحي** (٢٤ ديسمبر ٢٠٢٦، ٣٤٤): عدّ ١٦ على صنف ٢٠ كان
 * بيخلّي الافتتاحي +18 ومفيش سطر «جرد». الحارس ده بيثبت إن صف `stock_count` بيتحوّل لسطر حركة
 * بكميته قبل وبعد، فالسلسلة تحسبه والافتتاحي يفضل +20.
 */
describe("صف الجرد في سجل الحركات", () => {
  it("stock_count يطلع سطر «جرد» بـ before/after/delta", () => {
    const writes = [{ op: "stock_count", args: { id: "p1", qty: 16, base: 20, warehouseId: null }, clientId: "c1", createdAt: 1 }] as never;
    const rows = pendingAsStockMovements(writes);
    const count = rows.find((r) => r.kind === "count");
    expect(count).toBeTruthy();
    expect(Number(count!.qty_before)).toBe(20);
    expect(Number(count!.qty_after)).toBe(16);
    expect(Number(count!.delta)).toBe(-4);
  });
});

/**
 * **جردة واحدة = سطر واحد** (٣٠ ديسمبر ٢٠٢٦، ١٫٩٫٤٧٩: «جرد 0←2 (+2)» و«جرد 3←2 (−1)» في نفس
 * الدقيقة، والرصيد قفز 2 ← 416 ← 3 ← 2).
 *
 * الاعتماد بيكتب `stock_count` (أمر الرصيد) **و** `stock_movement` (سطر السجل بالأرقام الصح).
 * التحويل في `pendingAsStockMovements` كان بيعمل من الاتنين سطرين، وسطر الأمر بياخد `base` اللي
 * ممكن يطلع ٠. الحارس ده بيمنع رجوعه: السطر الصريح هو الوحيد اللي يظهر.
 */
describe("جردة واحدة ما تطلعش سطرين", () => {
  const countWrite = {
    op: "stock_count",
    args: { id: "p1", qty: 2, base: 0, warehouseId: null },
    clientId: "count-1",
    createdAt: 1_700_000_000_000,
  } as never;
  const logWrite = {
    op: "stock_movement",
    args: { product_id: "p1", warehouse_id: null, qty_before: 3, qty_after: 2, delta: -1, kind: "count", note: null, reference: null },
    clientId: "log-count-1",
    createdAt: 1_700_000_000_000,
  } as never;

  it("سطر واحد بس، وبالأرقام الصح (3←2 −1) مش (0←2 +2)", () => {
    const rows = pendingAsStockMovements([countWrite, logWrite]).filter((r) => r.kind === "count");
    expect(rows.length).toBe(1);
    expect(Number(rows[0]!.qty_before)).toBe(3);
    expect(Number(rows[0]!.qty_after)).toBe(2);
    expect(Number(rows[0]!.delta)).toBe(-1);
  });

  it("مجموع الحركات = الفرق الحقيقي (مفيش سطر وهمي يزحزح السلسلة)", () => {
    // الجردة 3→2: مجموع الحركات لازم يكون −1 بالظبط. بالسطر المكرر (0←2 +2) كان المجموع +1،
    // والسلسلة كانت تطلع رصيد افتتاحي وهمي +2 كل جردة (٣ من ٣ جردات على ١٫٩٫٤٧٩).
    const rows = pendingAsStockMovements([countWrite, logWrite]).filter((r) => r.kind === "count");
    const sum = rows.reduce((acc, r) => acc + Number(r.delta), 0);
    expect(sum).toBe(-1);
    expect(rows.every((r) => Number(r.qty_before) !== 0 || Number(r.qty_after) === 0)).toBe(true);
  });

  it("جردة قديمة من غير صف حركة صريح لسه بتطلع سطر", () => {
    const rows = pendingAsStockMovements([countWrite]).filter((r) => r.kind === "count");
    expect(rows.length).toBe(1);
    expect(Number(rows[0]!.qty_after)).toBe(2);
  });

  it("حركة صنف تاني مش بتشيل سطر الجرد", () => {
    const other = {
      op: "stock_movement",
      args: { product_id: "p2", warehouse_id: null, qty_before: 9, qty_after: 8, delta: -1, kind: "count", note: null, reference: null },
      clientId: "log-other",
      createdAt: 1_700_000_000_000,
    } as never;
    const rows = pendingAsStockMovements([countWrite, other]).filter((r) => r.kind === "count");
    expect(rows.map((r) => String(r.product_id)).sort()).toEqual(["p1", "p2"]);
  });
});
