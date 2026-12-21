import { describe, expect, it } from "vitest";
import { countLogRow, mergeStockLog, queuedCountsNotInLog, stockLogAsAuditRows, stockLogDeltas } from "./stock-log";

/**
 * **حركة الجرد تبقى حركة دايمة** (٢١ ديسمبر ٢٠٢٦، قرار مينا: «الرصيد = مجموع الحركات المسجلة»).
 * الحارس ده على المنطق: ما تتسجلش مرتين، والحركة اللي في الطابور ما تتعدّش لو هي أصلًا في السجل.
 */
const row = (id: string, before: number, after: number, clientId?: string) =>
  countLogRow({ id, productId: "p1", before, after, at: "2026-12-21T12:00:00.000Z", ...(clientId ? { clientId } : {}) });

describe("سجل حركات المخزون", () => {
  it("حركة الجرد بتتسجل بالرقمين — من النظام لرقم العدّ", () => {
    expect(row("m1", -12, 0)).toEqual({
      id: "m1",
      product_id: "p1",
      qty_before: -12,
      qty_after: 0,
      kind: "count",
      at: "2026-12-21T12:00:00.000Z",
      client_id: null,
      warehouse_id: null,
    });
  });

  it("نفس الحركة ما تتضافش مرتين (نفس المعرّف)", () => {
    const once = mergeStockLog([], [row("m1", -12, 0)]);
    const twice = mergeStockLog(once, [row("m1", -12, 0)]);
    expect(twice).toHaveLength(1);
  });

  it("إعادة المحاولة بنفس معرّف الكتابة ما بتضاعفش الحركة", () => {
    const once = mergeStockLog([], [row("m1", -12, 0, "c-1")]);
    const again = mergeStockLog(once, [row("m2", -12, 0, "c-1")]);
    expect(again).toHaveLength(1);
    expect(stockLogDeltas(again).get("p1")).toBe(12);
  });

  it("الحركة اللي في الطابور بتتعدّ مرة واحدة بس لما تكون اتسجلت في السجل", () => {
    const log = [row("m1", -12, 0, "c-1")];
    const queued = [
      { clientId: "c-1", op: "stock_count", args: { id: "p1", qty: 0, base: -12 } },
      { clientId: "c-2", op: "stock_count", args: { id: "p2", qty: 5, base: 2 } },
      { clientId: "c-3", op: "transfer", args: {} },
    ];
    expect(queuedCountsNotInLog(queued, log).map((w) => w.clientId)).toEqual(["c-2"]);
  });

  it("مجموع الحركات وقراءة الفحص من نفس السجل", () => {
    const log = mergeStockLog([], [row("m1", -12, 0), row("m2", 0, 5)]);
    expect(stockLogDeltas(log).get("p1")).toBe(17);
    expect(stockLogAsAuditRows(log)[0]).toEqual({
      product_id: "p1",
      qty_before: -12,
      qty_after: 0,
      kind: "count",
      created_at: "2026-12-21T12:00:00.000Z",
    });
  });
});
