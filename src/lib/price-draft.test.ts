import { describe, expect, it } from "vitest";
import { setDraftPrice, takeDraftPrices } from "./price-draft";

/**
 * **الرقم المكتوب في خانة السعر ما يضيعش لما اللوحة تقفل** (٢٥ ديسمبر ٢٠٢٦، vc278): الحفظ كان على
 * `blur` بس، وقفل اللوحة بيشيل الخانة من الشجرة من غير `blur` — الرقم يضيع.
 */
describe("مسودة سعر القايمة", () => {
  it("الرقم المكتوب بيتحفظ في المسودة ويتفضّى عند القفل", () => {
    const draft = new Map<string, string>();
    setDraftPrice(draft, "L1", "P1", "15");
    expect(draft.size).toBe(1);
    const pending = takeDraftPrices(draft);
    expect(pending).toEqual([{ listId: "L1", productId: "P1", value: "15" }]);
    expect(draft.size).toBe(0);
  });

  it("آخر رقم مكتوب لنفس الصنف هو اللي بيتحفظ", () => {
    const draft = new Map<string, string>();
    setDraftPrice(draft, "L1", "P1", "1");
    setDraftPrice(draft, "L1", "P1", "15");
    expect(takeDraftPrices(draft)).toEqual([{ listId: "L1", productId: "P1", value: "15" }]);
  });
});

import { upsertListPriceRow } from "./price-draft";

/**
 * **سعر القايمة كصف حقيقي** (٢٥ ديسمبر ٢٠٢٦، vc278): كان بيتحفظ في الطابور بس، فالشاشة تقول «مفيش
 * أصناف مسعّرة» والنسخة الاحتياطية تصدّر `price_list_prices` فاضي.
 */
describe("صف سعر القايمة على الجهاز", () => {
  const rows = [{ id: "r1", list_id: "L1", product_id: "P1", price: 10 }];

  it("سعر جديد بيتضاف كصف", () => {
    const next = upsertListPriceRow(rows, "L1", "P2", 15);
    expect(next).toHaveLength(2);
    expect(next.find((r) => r.product_id === "P2")?.price).toBe(15);
  });

  it("سعر متغيّر بيستبدل صفّه مش يكرّره", () => {
    const next = upsertListPriceRow(rows, "L1", "P1", 15);
    expect(next).toHaveLength(1);
    expect(next[0]!.price).toBe(15);
  });

  it("صفر = مش في القايمة ⇒ الصف بيتشال", () => {
    const next = upsertListPriceRow(rows, "L1", "P1", 0);
    expect(next).toHaveLength(0);
  });
});
