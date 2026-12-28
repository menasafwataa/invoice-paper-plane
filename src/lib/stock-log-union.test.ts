/**
 * **سجل الصنف ما يطلعش ناقص** (٢٨ ديسمبر ٢٠٢٨): `stock_movements:<productId>` بتترجع قبل السيرفر،
 * والرد ما كانش بيتضم على السجل العام — فحركات صنف وتقريره يطلعوا ناقصين. نفس نمط قطع الفواتير.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mergeStockMovements } from "./data";

const row = (id: string, product_id: string) => ({ id, product_id }) as never;

describe("stockMovementsQuery", () => {
  it("بتضم السجل العام للصنف بلا تكرار", () => {
    const out = mergeStockMovements([row("a", "p1")], [row("a", "p1"), row("b", "p1")], "p1");
    expect(out.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("صفوف صنف تاني ما تدخلش", () => {
    const out = mergeStockMovements([row("a", "p1"), row("x", "p2")], [row("y", "p2")], "p1");
    expect(out.map((r) => r.id)).toEqual(["a"]);
  });

  it("قوايم فاضية ما تكسرش", () => {
    expect(mergeStockMovements(null, null, "p1")).toEqual([]);
    expect(mergeStockMovements(undefined, [], "p1")).toEqual([]);
  });

  it("الاستعلام بينادي الدمج بعد الرد", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/data.ts"), "utf8");
    const at = src.indexOf("export const stockMovementsQuery");
    const body = src.slice(at, at + 1600);
    expect(body).toContain("mergeStockMovements(");
    expect(body).toContain("localStockLogOfProduct(");
  });
});
