import { describe, expect, it, vi } from "vitest";
import { enqueueInvoice } from "./offline-queue";

/**
 * **مفيش تخزين = مفيش حفظ** (٢٣ ديسمبر ٢٠٢٦): السند اللي اتطبع واختفى بعد إعادة التحميل.
 * الحارس ده بيمنع «اتحفظت» الكدبة لما localStorage مش متاح.
 */
describe("الطابور لما التخزين مش متاح", () => {
  it("بيرجّع stored=false بدل ما يقول اتحفظ", () => {
    const original = globalThis.localStorage;
    // localStorage مش متاح خالص (تخزين مقفول في الـWebView)
    Object.defineProperty(globalThis, "localStorage", { value: undefined, configurable: true });
    const out = enqueueInvoice("u1", { invoice_type: "cash_sale", party_id: "p1", total: 150 } as never, [], Date.now(), "k1");
    expect(out.stored).toBe(false);
    Object.defineProperty(globalThis, "localStorage", { value: original, configurable: true });
  });
});
