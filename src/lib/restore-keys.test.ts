import { describe, expect, it } from "vitest";
import { fillRestoreKeys } from "./backup";

/**
 * **سند من غير تاريخ = سند مش موجود** (٢٥ ديسمبر ٢٠٢٦).
 *
 * القياس على vc303: بعد استرجاع نسخة، الـ٤ سندات كانت في الكاش بـ`created_at` **مفقود**، وقايمة
 * السندات قالت «مفيش سندات» — والفلوس اترجعت. الاختبار ده بيثبت إن أي ملف داخل بيخرج وكل صف فيه
 * شايل `created_at`، حتى لو الملف نفسه ما فيهوش وقت تصدير.
 */
describe("الاسترجاع بيكمّل حقول الفلترة", () => {
  it("سندات بلا created_at بتاخد تاريخ وقت التصدير", () => {
    const file = {
      _meta: { exportedAt: "2026-12-22T08:00:00.000Z" },
      payments: [
        { id: "p1", amount: 300, number: "RC-00001" },
        { id: "p2", amount: 10 },
      ],
    };
    const out = fillRestoreKeys(file) as { payments: Array<Record<string, unknown>> };
    expect(out.payments.map((p) => p["created_at"])).toEqual([
      "2026-12-22T08:00:00.000Z",
      "2026-12-22T08:00:00.000Z",
    ]);
  });

  it("نسخة قديمة بلا وقت تصدير: تاريخ بديل دايمًا موجود — مش null", () => {
    const out = fillRestoreKeys({ payments: [{ id: "p1", amount: 5 }] }) as { payments: Array<Record<string, unknown>> };
    expect(typeof out.payments[0]!["created_at"]).toBe("string");
    expect(out.payments[0]!["created_at"]).not.toBe("");
    expect(out.payments[0]!["created_at"]).toBe("1970-01-01T00:00:00.000Z");
  });

  it("تاريخ موجود ما بيتغيّرش", () => {
    const out = fillRestoreKeys({ payments: [{ id: "p1", created_at: "2026-01-01T00:00:00.000Z" }] }) as {
      payments: Array<Record<string, unknown>>;
    };
    expect(out.payments[0]!["created_at"]).toBe("2026-01-01T00:00:00.000Z");
  });
});
