import { describe, expect, it } from "vitest";
import { countPendingDocuments } from "./pending";

/**
 * سند قبض اتعمل أوفلاين بيتخزن في طابور الكتابة (op = payment)، مش في طابور الفواتير. السطر اللي
 * بيقول «على الجهاز — لسه ما اترفعش» كان بيعدّ طابور الفواتير بس، فكان بيقول صفر والمستند موجود.
 */
describe("عدد المستندات المعلقة على الجهاز", () => {
  it("سند قبض واحد في طابور الكتابة = ١", () => {
    expect(countPendingDocuments([], [{ op: "payment" }])).toBe(1);
  });
  it("فاتورة + سند = ٢", () => {
    expect(countPendingDocuments([{}], [{ op: "payment" }])).toBe(2);
  });
  it("تعديل وحذف مش مستندات جديدة", () => {
    expect(countPendingDocuments([], [{ op: "payment_update" }, { op: "payment_delete" }, { op: "party" }])).toBe(0);
  });
  it("مصروف وعرض سعر وعهدة مستندات", () => {
    expect(countPendingDocuments([], [{ op: "expense" }, { op: "quotation" }, { op: "advance" }])).toBe(3);
  });
});

/**
 * **الصفوف المحلية مش «لسه ما اترفعش»** (٢٠ ديسمبر ٢٠٢٦): في شركة فيها مستخدم واحد كل فاتورة بتفضل
 * في الطابور، فكارت الرئيسية «شامل {n} مستند لسه ما اترفعش» كان بيكبر طول اليوم على شغل محفوظ.
 */
describe("عدّ المستندات المعلّقة بيتخطى المحلي", () => {
  it("الصفوف المحلية ما بتتعدّش", () => {
    expect(countPendingDocuments([{ local: true }, {}], [{ op: "payment", local: true }, { op: "expense" }])).toBe(2);
  });

  it("من غير علامة محلية العدد زي ما هو", () => {
    expect(countPendingDocuments([{}], [{ op: "payment" }])).toBe(2);
  });
});
