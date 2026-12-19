import { describe, expect, it } from "vitest";
import { statementHtml } from "./share";

/**
 * الكشف المطبوع ما يطبعش أصفار لما البيانات مش على الجهاز (٢٠ ديسمبر ٢٠٢٦).
 *
 * الشاشة كانت بتحمي («الأرصدة مش متاحة»)، والورق كان بيطبع «لا توجد حركات» وإجمالي مدين ٠ وإجمالي
 * دائن ٠ — ورقة بتتسلّم لعميل وتقول إنه ملوش مديونية.
 */
const settings = { currency: "ج.م", store_name: "شركة الاختبار", phone: null, address: null, invoice_footer: null } as never;

describe("كشف الحساب المطبوع", () => {
  it("مفيش صفوف والرصيد غير متاح ⇒ رسالة، مش جدول أصفار", () => {
    const html = statementHtml("كشف حساب", "عميل أ", [], null, "ج.م", "", settings);
    expect(html).not.toContain("لا توجد حركات");
    expect(html).toContain("نزّل بيانات الحساب الأول");
  });

  it("مفيش صفوف والرصيد معروف ⇒ «لا توجد حركات» زي الأول", () => {
    const html = statementHtml("كشف حساب", "عميل أ", [], 0, "ج.م", "", settings);
    expect(html).toContain("لا توجد حركات");
  });
});
