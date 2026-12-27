import { describe, expect, it } from "vitest";
import { zeroCountQuestion, zeroCountWarnings } from "./count-zero-guard";

/**
 * **صفر على صنف كان فيه رصيد: سؤال** (٢٧ ديسمبر ٢٠٢٦) — الحالات الثلاث المقيسة من دامب مينا:
 * «غزل بنات ١٠ ج» ٥⇒٠ · «ملوخية بسمة» ٥⇒٠ · «كبده الشيف طبق» ٧⇒٠.
 */
const stored = new Map([
  ["g", 5],
  ["m", 5],
  ["k", 7],
  ["empty", 0],
]);

describe("حارس الصفر في الجرد", () => {
  it("الأصناف التلاتة اللي رجعت لصفر بتتسأل بأرقامها", () => {
    const w = zeroCountWarnings(
      [
        { id: "g", name: "غزل بنات ١٠ ج", qty: 0 },
        { id: "m", name: "ملوخية بسمة", qty: 0 },
        { id: "k", name: "كبده الشيف طبق", qty: 0 },
      ],
      stored,
    );
    expect(w.map((x) => [x.name, x.was])).toEqual([
      ["غزل بنات ١٠ ج", 5],
      ["ملوخية بسمة", 5],
      ["كبده الشيف طبق", 7],
    ]);
    const q = zeroCountQuestion(w);
    expect(q).toContain("غزل بنات ١٠ ج");
    expect(q).toContain("كان 5");
    expect(q).toContain("3");
  });

  it("جرد عادي (مش صفر) مفيش سؤال — الاعتماد يفضل دوسة واحدة", () => {
    expect(zeroCountWarnings([{ id: "g", name: "غزل", qty: 3 }], stored)).toEqual([]);
  });

  it("صنف رصيده صفر أصلًا واتجرد صفر: مفيش سؤال (مفيش رقم بيروح)", () => {
    expect(zeroCountWarnings([{ id: "empty", name: "فاضي", qty: 0 }], stored)).toEqual([]);
  });

  it("أكتر من ٣: الرسالة بتعدّ الباقي", () => {
    const many = ["a", "b", "c", "d", "e"].map((id) => ({ id, name: id, qty: 0 }));
    const w = zeroCountWarnings(many, new Map(many.map((r) => [r.id, 4])));
    expect(w).toHaveLength(5);
    expect(zeroCountQuestion(w)).toContain("2 صنف كمان");
  });
});
