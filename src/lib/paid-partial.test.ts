import { describe, expect, it } from "vitest";
import { paidFromInput } from "./paid-parts";
import { paidAmountOnSave } from "./invoice-edit-save";
import { remainingOf } from "./accounting";
import { accountLines } from "./share";

/**
 * **المدفوع = اللي المستخدم كتبه** (٢٣ ديسمبر ٢٠٢٦، ٢٨٦).
 *
 * فاتورة ٢٤ ج.م والعميل دفع ١٠ كانت بتتحفظ «مدفوع ٢٤» — في الكاشير وفي فاتورة البيع. الخزنة
 * والرصيد والورقة المطبوعة كلهم كانوا بيقولوا إنه دفع كل حاجة. الأرقام هنا هي العقد.
 */
const cash = (total: number, typed: number) => paidFromInput({ cashMode: true, total, partsTotal: 0, typed });
const credit = (total: number, typed: number) => paidFromInput({ cashMode: false, total, partsTotal: 0, typed });

describe("المدفوع في فاتورة نقدي", () => {
  it("مدفوع كامل: الحقل زي ما بيفتح على الإجمالي ⇒ الإجمالي", () => {
    expect(cash(24, 24)).toBe(24);
  });
  it("مدفوع جزئي: ١٠ من ٢٤ ⇒ ١٠ (مش ٢٤)", () => {
    expect(cash(24, 10)).toBe(10);
  });
  it("مدفوع صفر: ٠ من ٢٤ ⇒ ٠", () => {
    expect(cash(24, 0)).toBe(0);
  });
  it("أكتر من الإجمالي: بيفضل زي ما كتبه (الزيادة بتخصم من رصيده)", () => {
    // القاعدة اللي بعدها (٢٥ ديسمبر): المدفوع فلوس اتحركت، والزيادة بتتحسب على رصيد الطرف —
    // فالتست ده كان بيقصّها على الإجمالي، والصح إنها تفضل زي ما المستخدم كتبها.
    expect(cash(24, 30)).toBe(30);
  });
});

describe("المدفوع في فاتورة آجلة", () => {
  it("جزئي ⇒ زي ما كتبه", () => expect(credit(100, 40)).toBe(40));
  it("صفر ⇒ صفر", () => expect(credit(100, 0)).toBe(0));
});

describe("الحفظ بياخد نفس الرقم", () => {
  it("فاتورة جديدة نقدي جزئية: ١٠ من ٢٤ بتتحفظ ١٠", () => {
    const paid = paidAmountOnSave({ isReturn: false, editing: null, paidNow: cash(24, 10), kind: "cash", total: 24 });
    expect(paid).toBe(10);
  });
  it("نفس الحالة من الكاشير (نفس الدالة)", () => {
    const paid = paidAmountOnSave({ isReturn: false, editing: null, paidNow: cash(24, 10), kind: "cash", total: 24 });
    expect(paid).toBe(10);
  });
});

describe("الفاتورة الجزئية كاملة: ٢٤ والفايدة ١٠", () => {
  const total = 24;
  const paid = paidAmountOnSave({ isReturn: false, editing: null, paidNow: cash(total, 10), kind: "cash", total });

  it("المحفوظ ١٠ والباقي ١٤", () => {
    expect(paid).toBe(10);
    expect(remainingOf({ total, paid_amount: paid })).toBe(14);
  });

  it("والورقة المطبوعة بتقول نفس الرقمين", () => {
    const invoice = { id: "i", invoice_type: "sale", total, paid_amount: paid, party_id: null, party_name: "نقدي", refund_cash: 0 } as never;
    const lines = accountLines(invoice, undefined, ((n: unknown) => String(n)) as never, (() => "") as never);
    expect(lines.map((l) => [l.label, l.value])).toEqual([
      ["إجمالي الفاتورة", "24"],
      ["المدفوع", "10"],
      ["الباقي", "14"],
    ]);
  });
});

describe("٢٨٩: خانة فاضية مش صفر", () => {
  it("نقدي والخانة ما اتلمستش ⇒ المدفوع = الإجمالي", () => {
    expect(paidFromInput({ cashMode: true, total: 12, partsTotal: 0, typed: 0, touched: false })).toBe(12);
  });
  it("نقدي والعميل كتب صفر بنفسه ⇒ المدفوع صفر", () => {
    expect(paidFromInput({ cashMode: true, total: 12, partsTotal: 0, typed: 0, touched: true })).toBe(0);
  });
  it("نقدي وكتب ٥ من ١٢ ⇒ ٥", () => {
    expect(paidFromInput({ cashMode: true, total: 12, partsTotal: 0, typed: 5, touched: true })).toBe(5);
  });
  it("آجل والخانة فاضية ⇒ صفر", () => {
    expect(paidFromInput({ cashMode: false, total: 12, partsTotal: 0, typed: 0, touched: false })).toBe(0);
  });
});

describe("٢٩٦: تعديل فاتورة نقدية ما بيمسّش المدفوع", () => {
  const editing = { invoice_type: "cash_sale", total: 24, paid_amount: 10 };
  it("زاد الإجمالي ٢٤ → ٣٦: المدفوع يفضل ١٠", () => {
    expect(paidAmountOnSave({ isReturn: false, editing, paidNow: 0, kind: "cash", total: 36 })).toBe(10);
  });
  it("قلّ الإجمالي ٢٤ → ١٢: المدفوع يفضل ١٠ (مش ١٢ ومش ٣٦)", () => {
    expect(paidAmountOnSave({ isReturn: false, editing, paidNow: 0, kind: "cash", total: 12 })).toBe(10);
  });
  it("فاتورة قديمة نقدي بمدفوع صفر: تفضل زي السلوك القديم (الإجمالي)", () => {
    const legacy = { invoice_type: "cash_sale", total: 24, paid_amount: 0 };
    expect(paidAmountOnSave({ isReturn: false, editing: legacy, paidNow: 0, kind: "cash", total: 24 })).toBe(24);
  });
});

describe("قرار مينا ٢٣ ديسمبر: النقدي مدفوع بالكامل", () => {
  it("نقدي بخانة فاضية ⇒ الإجمالي (والرصيد مش بيتحرك)", () => {
    const paid = paidFromInput({ cashMode: true, total: 24, partsTotal: 0, typed: 0, touched: false });
    expect(paid).toBe(24);
    expect(24 - paid).toBe(0);
  });
  it("مسح الخانة في النقدي ⇒ ترجع الإجمالي مش صفر", () => {
    expect(paidFromInput({ cashMode: true, total: 24, partsTotal: 0, typed: 0, touched: false })).toBe(24);
  });
  it("دفع جزء في النقدي مسموح لو كتبه", () => {
    expect(paidFromInput({ cashMode: true, total: 24, partsTotal: 0, typed: 10, touched: true })).toBe(10);
  });
});
