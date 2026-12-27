import { beforeEach, describe, expect, it } from "vitest";
import { missingStocktakes, seedFromQueue, type StocktakeRecord } from "./stocktake-history";

/**
 * **الجردات اللي في الطابور** (٢٧ ديسمبر ٢٠٢٦، مينا: «فين الجردات القديمه دي»): جردة اتّعمدت وسجلها
 * ما اتكتبش بتبان من صفوف `stock_count` اللي في الطابور. ده اللي بيمنع الشاشة من إنها تقول «مفيش
 * جردات محفوظة» وفيه جردات على الجهاز.
 */
const count = (id: string, qty: number, base: number, at: number) => ({
  op: "stock_count",
  createdAt: at,
  args: { id, qty, base, warehouseId: null },
});

const products = [
  { id: "p1", name: "جلاش فايف ستار" },
  { id: "p2", name: "كاروهات بانيه ٩٠٠ جرام" },
];

beforeEach(() => localStorage.clear());

describe("الجردات من الطابور", () => {
  it("كل جردة = سطر واحد، بأسماء الأصناف وأرقامها", () => {
    const at = 1_797_885_000_000;
    const records = seedFromQueue(
      [
        count("p1", 3, 0, at),
        count("p2", 0, 1, at + 30_000),
        count("p1", 7, 3, at + 60 * 60 * 1000),
      ],
      products,
    );
    expect(records).toHaveLength(2);
    expect(records[0]!.items).toHaveLength(2);
    expect(records[0]!.items[0]).toMatchObject({ id: "p1", name: "جلاش فايف ستار", qty: 3, systemQty: 0 });
    expect(records[1]!.items).toHaveLength(1);
    expect(records[1]!.at).toBe(at + 60 * 60 * 1000);
  });

  it("ما بياخدش غير صفوف الجرد — الحركة والدفع ما بيعملوش جردة", () => {
    const records = seedFromQueue(
      [
        count("p1", 3, 0, 1_797_885_000_000),
        { op: "stock_movement", createdAt: 1_797_885_100_000, args: { product_id: "p1", delta: 3, kind: "count" } },
        { op: "payment", createdAt: 1_797_885_200_000, args: { amount: 100 } },
      ],
      products,
    );
    expect(records).toHaveLength(1);
    expect(records[0]!.items).toHaveLength(1);
  });

  it("صنف مش على قائمة الجهاز بيظهر بمعرّفه مش بيختفي", () => {
    const records = seedFromQueue([count("gone", 2, 0, 1_797_885_000_000)], products);
    expect(records[0]!.items[0]).toMatchObject({ id: "gone", name: "gone", qty: 2 });
  });

  it("جردة مسجّلة بالفعل ما بتتكررش من الطابور (نفس الوقت = نفس الجردة)", () => {
    const at = 1_797_885_000_000;
    const saved: StocktakeRecord[] = [{ id: "real-1", at, items: [{ id: "p1", name: "x", qty: 3, systemQty: 0 }] }];
    const fromQueue = seedFromQueue([count("p1", 3, 0, at + 2_000)], products);
    expect(missingStocktakes(saved, fromQueue)).toHaveLength(0);
  });

  it("جردة قديمة في الطابور بتتضاف للي في السجل، ومفيش تعليم على الطابور", () => {
    localStorage.setItem("owrites-v1:u1", JSON.stringify([count("p1", 3, 0, 1_797_885_000_000)]));
    const saved: StocktakeRecord[] = [
      { id: "real-2", at: 1_797_900_000_000, items: [{ id: "p1", name: "x", qty: 7, systemQty: 3 }] },
    ];
    const added = missingStocktakes(saved, seedFromQueue([count("p1", 3, 0, 1_797_885_000_000)], products));
    expect(added).toHaveLength(1);
    // القراءة من الطابور ما بتغيّرش الصف: مفيش applied ومفيش حذف.
    const rows = JSON.parse(localStorage.getItem("owrites-v1:u1")!) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]!["applied"]).toBeUndefined();
  });
});
