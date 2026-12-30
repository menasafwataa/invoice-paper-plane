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
    // **سطر واحد على الأقل** (٣٠ ديسمبر ٢٠٢٦): `enqueueInvoice` بقت بترفض الفاتورة اللي إجماليها > ٠
    // وبلا بنود (`assertInvoiceHasItems`) قبل ما توصل لتخزين أصلًا — والحارس ده عن التخزين، مش عن
    // البنود. الفاتورة بقت سليمة عشان الاختبار يقيس اللي هو مكتوب له: التخزين الغائب ⇒ stored=false.
    const items = [{ product_id: "p1", qty: 1, price: 150, total: 150 } as never];
    const out = enqueueInvoice("u1", { invoice_type: "cash_sale", party_id: "p1", total: 150 } as never, items, Date.now(), "k1");
    expect(out.stored).toBe(false);
    Object.defineProperty(globalThis, "localStorage", { value: original, configurable: true });
  });
});
