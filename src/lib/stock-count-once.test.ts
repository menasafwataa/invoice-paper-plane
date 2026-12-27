import { describe, expect, it } from "vitest";
import { pendingCountQuantities, queuedCountMovements } from "./local-ledger";

/**
 * **حماية الخصم مرتين قبل فتح `APPLY_STOCK_ON_SAVE`** (٢٧ ديسمبر ٢٠٢٦، قياس على دامب مينا):
 *
 * ٣١ صنف عندهم أكتر من جرد في الطابور (لحد ٥)، وكل جرد فيه `base` = الرقم اللي قبله. جمع فروق
 * الجردات كلها بيسيب أثر الجردات القديمة مرتين: صنف اتعدّ 0 → 10 → 13 → 29 كان بيتطبّق عليه
 * (+10 ثم +3 ثم +16) فوق رقم اتغيّر خلاص. الصح: **آخر جرد بس** هو الكمية.
 *
 * والتست ده بيفشل قبل الإصلاح: `pendingCountQuantities` كانت بتاخد آخر واحد في القايمة، مش آخر
 * واحد بالوقت.
 */
type CountWrite = {
  op: "stock_count";
  args: { id: string; qty: number; base?: number; warehouseId?: string | null };
  createdAt: string;
  clientId?: string;
  qid?: string;
};

const count = (id: string, qty: number, base: number, createdAt: string): CountWrite => ({
  op: "stock_count",
  args: { id, qty, base, warehouseId: "w1" },
  createdAt,
  clientId: `c-${createdAt}`,
  qid: `q-${createdAt}`,
});

describe("آخر جرد بس لكل صنف", () => {
  it("الكمية = آخر جرد بالوقت، مش آخر واحد في القايمة", () => {
    const writes = [
      count("p1", 29, 13, "2026-12-26T10:00:00.000Z"),
      count("p1", 13, 10, "2026-12-26T09:00:00.000Z"),
      count("p1", 0, -10, "2026-12-24T09:00:00.000Z"),
      count("p1", 10, 0, "2026-12-25T09:00:00.000Z"),
    ] as never[];
    // القايمة مش مرتبة: أول عنصر هو الأحدث.
    expect(pendingCountQuantities(writes).get("p1")).toBe(29);
  });

  it("الفرق المحسوب هو فرق آخر جرد بس (مش مجموع كل الفروق)", () => {
    const writes = [
      count("p1", 29, 13, "2026-12-26T10:00:00.000Z"),
      count("p1", 13, 10, "2026-12-26T09:00:00.000Z"),
      count("p1", 10, 0, "2026-12-25T09:00:00.000Z"),
    ] as never[];
    const movements = queuedCountMovements(writes);
    expect(movements).toHaveLength(1);
    expect(movements[0]?.qty).toBe(16); // 29 − 13
    expect(movements[0]?.source).toBe("count");
  });

  it("صنفين مختلفين كل واحد بياخد آخر جرده", () => {
    const writes = [
      count("p1", 5, 0, "2026-12-26T10:00:00.000Z"),
      count("p2", 7, 2, "2026-12-26T11:00:00.000Z"),
      count("p2", 2, 0, "2026-12-25T11:00:00.000Z"),
    ] as never[];
    const q = pendingCountQuantities(writes);
    expect(q.get("p1")).toBe(5);
    expect(q.get("p2")).toBe(7);
  });

  it("جرد من غير تغيير ما بيعملش حركة", () => {
    const writes = [count("p1", 4, 4, "2026-12-26T10:00:00.000Z")] as never[];
    expect(queuedCountMovements(writes)).toHaveLength(0);
    expect(pendingCountQuantities(writes).get("p1")).toBe(4);
  });
});
describe("إعادة إنتاج حالة مينا: بامية بسمة · فاتورة ١٨ · عدّ ٧ · مكتوب صفر (٢٢ ديسمبر ٦:٣٣ م)", () => {
  /**
   * من دامب مينا نفسه: الصنف `بامية بسمة` عنده جردين في الطابور — (٠ من أساس ١) بتاريخ ٢٢ ديسمبر،
   * و(٧ من أساس ٠) بتاريخ ٢٣ ديسمبر. الشكوى كانت إن المكتوب صفر مع إن العدّ ٧.
   * القاعدة اللي بتغطيها: **آخر جرد بالوقت** هو الكمية، مش أول واحد ولا مجموع الفروق.
   */
  const writes = [
    count("7d962a5f-0a5a-58df-9c0d-95e77508fcf7", 0, 1, "2026-12-22T18:33:00.000Z"),
    count("7d962a5f-0a5a-58df-9c0d-95e77508fcf7", 7, 0, "2026-12-23T22:36:00.000Z"),
  ] as never[];

  it("الكمية الناتجة ٧ مش صفر", () => {
    expect(pendingCountQuantities(writes).get("7d962a5f-0a5a-58df-9c0d-95e77508fcf7")).toBe(7);
  });

  it("الحركة المحسوبة +٧ مرة واحدة", () => {
    const movements = queuedCountMovements(writes);
    expect(movements).toHaveLength(1);
    expect(movements[0]?.qty).toBe(7);
  });

  it("ولو الطابور وصل بترتيب مقلوب، النتيجة واحدة", () => {
    const reversed = [...writes].reverse() as never[];
    expect(pendingCountQuantities(reversed).get("7d962a5f-0a5a-58df-9c0d-95e77508fcf7")).toBe(7);
  });
});
