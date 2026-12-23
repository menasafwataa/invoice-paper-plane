import { describe, expect, it } from "vitest";
import { draftTypeMatches } from "./invoice-draft";

/**
 * **مسودة فاتورة الشراء ما ترجعش فاتورة بيع** (٢١ ديسمبر ٢٠٢٦، مينا): قفل البرنامج في نص فاتورة
 * شراء، ولما رجع لقى المسودة معروضة كبيع. الفلوس كانت هتتحسب على العميل بدل المورد.
 */
describe("نوع المسودة", () => {
  it("مسودة شراء على شاشة شراء: مقبولة", () => {
    expect(draftTypeMatches({ invoiceType: "purchase" }, "purchase")).toBe(true);
  });

  it("مسودة شراء على شاشة بيع: مرفوضة", () => {
    expect(draftTypeMatches({ invoiceType: "purchase" }, "sale")).toBe(false);
    expect(draftTypeMatches({ invoiceType: "purchase" }, null)).toBe(false);
  });

  it("مسودة بيع على شاشة شراء: مرفوضة", () => {
    expect(draftTypeMatches({ invoiceType: "sale" }, "purchase")).toBe(false);
  });

  it("«بيع» بتشمل النقدي والآجل", () => {
    expect(draftTypeMatches({ invoiceType: "cash_sale" }, "sale")).toBe(true);
    expect(draftTypeMatches({ invoiceType: "credit_sale" }, "sale")).toBe(true);
  });

  it("مسودة قديمة من غير نوع: تتعرض على شاشة البيع بس", () => {
    // **ده كان باج** (٢٣ ديسمبر ٢٠٢٦): `return true` للمسودة اللي بلا نوع كان معناه إنها تتعرض
    // على أي شاشة — فمسودة شراء اتسجلت بلا نوع (الشاشة اتفتحت من غير `?type=`) رجعت كفاتورة بيع،
    // وده اللي مينا شافه. الشغل القديم ما بيضيعش: بيفضل ظاهر على شاشة البيع الافتراضية.
    expect(draftTypeMatches({ invoiceType: null }, "sale")).toBe(true);
    expect(draftTypeMatches({}, "sale")).toBe(true);
    expect(draftTypeMatches({}, "purchase")).toBe(false);
  });

  it("مرتجع شراء على شاشة مرتجع شراء: مقبول · وعلى بيع: مرفوض", () => {
    expect(draftTypeMatches({ invoiceType: "purchase_return" }, "purchase_return")).toBe(true);
    expect(draftTypeMatches({ invoiceType: "purchase_return" }, "sale")).toBe(false);
  });
});
