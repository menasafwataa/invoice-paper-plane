// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

/**
 * **شكل الطابور على الجهاز بيتقاس بمفتاح مصطنع** (٢٨ ديسمبر ٢٠٢٦، طلب الوالد): المفتاح الحقيقي
 * بيتفضّى في ثواني بعد الحفظ، فمقدرناش نشوف `{raw, parsed}` عليه. الاختبار ده بيحط مفتاح فيه صفين:
 * واحد سليم وواحد ناقص (مفيهوش `invoice`)، وبيتأكد إن العدّاد بيقول **٢ خام و١ مقبول** — يعني
 * الصف الناقص بيبان في الرقم بدل ما يختفي.
 */
beforeEach(() => localStorage.clear());

describe("عدّاد مفاتيح الطابور", () => {
  it("بيعدّ الصفوف الخام والمقبولة، وبيبان المفتاح الناقص", async () => {
    const { queueKeyCounts } = await import("./backup");
    const uid = "u-counts";
    const good = { localId: "L1", createdAt: 1, invoice: { id: "L1", total: 100, invoice_type: "sale" }, items: [{ qty: 1 }] };
    const bad = { localId: "L2", createdAt: 2 };
    localStorage.setItem(`oqueue-v2:${uid}:c1`, JSON.stringify([good, bad]));
    localStorage.setItem(`owrites-v1:${uid}`, JSON.stringify([{ id: "w1" }, { id: "w2" }]));

    const counts = queueKeyCounts(uid);
    expect(counts[`oqueue-v2:${uid}:c1`]).toEqual({ raw: 2, parsed: 1 });
    expect(counts[`owrites-v1:${uid}`]).toEqual({ raw: 2, parsed: 0 });
    expect(Object.keys(counts)).toHaveLength(2);
  });

  it("مفتاح مستخدم تاني ما بيتعدّش", async () => {
    const { queueKeyCounts } = await import("./backup");
    localStorage.setItem(`oqueue-v2:other:c1`, JSON.stringify([{ localId: "x" }]));
    expect(queueKeyCounts("u-counts")).toEqual({});
    expect(queueKeyCounts(null)).toEqual({});
  });
});
