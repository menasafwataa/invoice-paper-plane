import { describe, expect, it } from "vitest";
import { queuedCountMovements } from "./local-ledger";

/**
 * **حركة الجرد ما تتعدّش مرتين** (٢١ ديسمبر ٢٠٢٦): بعد ما الجرد بقى ليه حركة دايمة في سجل الجهاز،
 * حسابها كمان من الطابور بيضاعف الفرق — والرصيد يطلع غلط.
 */
const write = (clientId: string, before: number, after: number) =>
  ({ op: "stock_count", clientId, createdAt: 1, args: { id: "p1", qty: after, base: before, warehouseId: null } }) as never;

describe("حركات الجرد من الطابور", () => {
  it("من غير سجل: الحركة بتتحسب من الطابور زي الأول", () => {
    const moves = queuedCountMovements([write("c-1", -12, 0)]);
    expect(moves).toHaveLength(1);
    expect(moves[0]!.qty).toBe(12);
  });

  it("لو الحركة اتسجلت في السجل: ما بتتحسبش تاني من الطابور", () => {
    expect(queuedCountMovements([write("c-1", -12, 0)], new Set(["c-1"]))).toEqual([]);
  });

  it("الحركات التانية اللي لسه مش في السجل بتفضل محسوبة", () => {
    const moves = queuedCountMovements([write("c-1", -12, 0), write("c-2", 0, 5)], new Set(["c-1"]));
    expect(moves).toHaveLength(1);
    expect(moves[0]!.qty).toBe(5);
  });
});
