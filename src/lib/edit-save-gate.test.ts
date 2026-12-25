import { describe, expect, it } from "vitest";
import { editSaveGate } from "./invoice-edit-save";

/**
 * **تعديل فاتورة آجل ما يتحفظش قبل ما الفاتورة توصل** (٢٥ ديسمبر ٢٠٢٦، مراجع الفلوس على vc306).
 *
 * الشاشة كانت بتفتح على «نقدي» افتراضي لحد ما الفاتورة تتحمّل. البوابة القديمة
 * (`!!edit && !!editing && (...)`) كانت **false** في التانية دي بالظبط — أي الحفظ مفتوح وقت الخطر.
 * دوسة واحدة بتحوّل الآجل نقدي وتسمح الدين من رصيد العميل.
 */
const base = { editRequested: true, loaded: true, missingParty: false, missingItems: false };

describe("بوابة حفظ التعديل", () => {
  it("الفاتورة لسه ما وصلتش ⇒ الحفظ مقفول", () => {
    expect(editSaveGate({ ...base, loaded: false })).toEqual({ blocked: true, why: "loading" });
  });
  it("وصلت ⇒ الحفظ مفتوح", () => {
    expect(editSaveGate(base)).toEqual({ blocked: false, why: null });
  });
  it("العميل مش محمّل ⇒ مقفول", () => {
    expect(editSaveGate({ ...base, missingParty: true }).why).toBe("party");
  });
  it("البنود مش محمّلة ⇒ مقفول", () => {
    expect(editSaveGate({ ...base, missingItems: true }).why).toBe("items");
  });
  it("فاتورة جديدة (مش تعديل) ⇒ مفيش بوابة", () => {
    expect(editSaveGate({ ...base, editRequested: false, loaded: false }).blocked).toBe(false);
  });
});
