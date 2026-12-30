// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  STOCKTAKE_HISTORY_KEY,
  STOCKTAKE_HISTORY_MAX,
  pushStocktake,
  readStocktakeHistory,
  recordCountedStocktake,
  recordStocktake,
  movementsAfter,
  movementsSentence,
  restorePlan,
  restoreSummary,
  seedFromTrace,
  traceLineOf,
  type StocktakeRecord,
} from "./stocktake-history";

const rec = (id: string, at: number, items: Array<[string, number, number]>): StocktakeRecord => ({
  id,
  at,
  items: items.map(([name, qty, systemQty], i) => ({ id: `p${i}`, name, qty, systemQty })),
});

beforeEach(() => localStorage.clear());

describe("سجل الجردات", () => {
  it("الحد بعدد الجردات مش بالسطور — جردة كبيرة ما تطردش جردة قديمة لوحدها", () => {
    let list: StocktakeRecord[] = [];
    const big = rec("big", 1, Array.from({ length: 200 }, (_, i) => [`صنف ${i}`, 0, 5] as [string, number, number]));
    list = pushStocktake(list, big);
    expect(list).toHaveLength(1);
    for (let i = 0; i < 3; i += 1) list = pushStocktake(list, rec(`r${i}`, 10 + i, [["صنف", 0, 5]]));
    expect(list.map((r) => r.id)).toEqual(["big", "r0", "r1", "r2"]);
  });

  it("بيحتفظ بآخر ٥٠ جردة بس ويطرد الأقدم", () => {
    let list: StocktakeRecord[] = [];
    for (let i = 0; i < 60; i += 1) list = pushStocktake(list, rec(`r${i}`, i, [["صنف", 0, 5]]));
    expect(list).toHaveLength(STOCKTAKE_HISTORY_MAX);
    expect(list[0]!.id).toBe("r10");
    expect(list[list.length - 1]!.id).toBe("r59");
  });

  it("الكتابة والقراءة من الجهاز", () => {
    recordStocktake(rec("x", 5, [["كبدة", 0, 27]]));
    const back = readStocktakeHistory();
    expect(back).toHaveLength(1);
    expect(back[0]!.items[0]).toEqual({ id: "p0", name: "كبدة", qty: 0, systemQty: 27 });
    expect(localStorage.getItem(STOCKTAKE_HISTORY_KEY)).toContain("كبدة");
  });

  it("جردة فاضية مش بتتسجل", () => {
    recordStocktake({ id: "empty", at: 1, items: [] });
    expect(readStocktakeHistory()).toEqual([]);
  });

  it("التعبئة من سطور السجل: كل سطور جوه ٥ دقايق = جردة واحدة", () => {
    const t = 1_700_000_000_000;
    const rows = [
      { at: t, step: "counts", text: "مدخلات ٣ · تغييرات ٢" },
      { at: t + 1000, step: "write", text: traceLineOf({ id: "", name: "كبدة صافي سورية", qty: 0, systemQty: 27 }) },
      { at: t + 1200, step: "write", text: traceLineOf({ id: "", name: "صنف تاني", qty: 3, systemQty: -1 }) },
      { at: t + 10 * 60 * 1000, step: "write", text: traceLineOf({ id: "", name: "جردة تانية", qty: 0, systemQty: 9 }) },
    ];
    const seeded = seedFromTrace(rows);
    expect(seeded).toHaveLength(2);
    expect(seeded[0]!.items.map((i) => [i.name, i.qty, i.systemQty])).toEqual([
      ["كبدة صافي سورية", 0, 27],
      ["صنف تاني", 3, -1],
    ]);
    expect(seeded[1]!.items[0]!.name).toBe("جردة تانية");
  });

  it("جردة فيها صنف فاشل بتتسجل بكل أصنافها والفاشل معلّم", () => {
    const items = [
      { id: "p1", name: "كبدة", qty: 0, systemQty: 27 },
      { id: "p2", name: "بامية", qty: 3, systemQty: 4 },
      { id: "p3", name: "صنف مش في القائمة", qty: 0, systemQty: 9 },
    ];
    const saved = recordCountedStocktake(items, new Set(["p3"]), 1_700_000_000_000);
    expect(saved).not.toBeNull();
    const back = readStocktakeHistory();
    expect(back).toHaveLength(1);
    expect(back[0]!.items).toHaveLength(3);
    expect(back[0]!.items.filter((i) => i.failed)).toEqual([{ id: "p3", name: "صنف مش في القائمة", qty: 0, systemQty: 9, failed: true }]);
    expect(back[0]!.items.find((i) => i.id === "p1")?.qty).toBe(0);
  });

  it("حركات بعد الجردة بتتحسب بأنواعها", () => {
    const record = rec("r", 1_700_000_000_000, [["كبدة", 0, 27], ["بامية", 0, 4]]);
    const after = 1_700_000_000_000 + 60_000;
    const invoices = [
      { created_at: new Date(after).toISOString(), invoice_type: "credit_sale", invoice_items: [{ product_id: "p0", product_name: "كبدة" }] },
      { created_at: new Date(after + 1000).toISOString(), invoice_type: "purchase", invoice_items: [{ product_id: "p0", product_name: "كبدة" }] },
      { created_at: new Date(after + 2000).toISOString(), invoice_type: "sale_return", invoice_items: [{ product_id: "p1", product_name: "بامية" }] },
      { created_at: new Date(after + 3000).toISOString(), invoice_type: "credit_sale", invoice_items: [{ product_id: "zzz", product_name: "صنف تاني" }] },
      { created_at: new Date(1_699_999_000_000).toISOString(), invoice_type: "credit_sale", invoice_items: [{ product_id: "p0", product_name: "كبدة" }] },
    ];
    const m = movementsAfter(record, invoices, [{ op: "stock_count", createdAt: after + 5000, args: { id: "p0" } }]);
    expect(m.sales).toBe(1);
    expect(m.purchases).toBe(1);
    expect(m.returns).toBe(1);
    expect(m.counts).toBe(1);
    expect(m.total).toBe(4);
    expect(m.items).toContain("كبدة");
    expect(movementsSentence(m)).toContain("هيمسح أثرها");
  });

  it("تعديل كمية بعد الجردة بيتقال في المعاينة", () => {
    const record = rec("r", 1_700_000_000_000, [["كبدة", 0, 27]]);
    const after = 1_700_000_000_000 + 60_000;
    const m = movementsAfter(record, [], [
      { op: "stock_movement", createdAt: after, args: { product_id: "p0", kind: "manual", qty_before: 27, qty_after: 30 } },
      { op: "stock_movement", createdAt: after + 1000, args: { product_id: "zzz", kind: "manual", qty_before: 1, qty_after: 2 } },
      { op: "stock_movement", createdAt: 1_699_999_000_000, args: { product_id: "p0", kind: "manual", qty_before: 27, qty_after: 30 } },
    ]);
    expect(m.manual).toBe(1);
    expect(m.total).toBe(1);
    expect(movementsSentence(m)).toContain("تعديل كمية");
  });

  it("مفيش حركات ⇒ الرسالة بتقول مفيش", () => {
    const record = rec("r", 1_700_000_000_000, [["كبدة", 0, 27]]);
    const m = movementsAfter(record, [], []);
    expect(m.total).toBe(0);
    expect(movementsSentence(m)).toContain("مفيش حركات");
  });

  it("المعاينة بتقول اللي هيتغيّر بس، وبتلاقي الصنف بالاسم لو المعرّف مش موجود", () => {
    const record = rec("r", 1, [["كبدة", 0, 27], ["مطابق", 4, 4], ["مش موجود", 0, 3]]);
    const current = [
      { id: "p0", name: "كبدة", qty: -27 },
      { id: "p1", name: "مطابق", qty: 4 },
    ];
    const plan = restorePlan(record, current);
    expect(plan).toEqual([{ id: "p0", name: "كبدة", from: -27, to: 0 }]);
    expect(restoreSummary(plan)).toContain("1 صنف هيتغيّر");
    expect(restoreSummary(plan)).toContain("-27→0");
  });
});
