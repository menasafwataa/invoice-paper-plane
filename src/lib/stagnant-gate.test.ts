import { describe, expect, it } from "vitest";
import { stagnantState } from "./stagnant-gate";

describe("أصناف راكدة — قبل البيانات", () => {
  it("ميرور فيه صفوف ⇒ جاهز", () => {
    expect(stagnantState({ mirrorRows: 10, invoiceRows: 0, invoicesMissing: false })).toBe("ready");
  });
  it("القايمة فيها صفوف ⇒ جاهز", () => {
    expect(stagnantState({ mirrorRows: 0, invoiceRows: 5, invoicesMissing: false })).toBe("ready");
  });
  it("مفيش أي مصدر ⇒ مش جاهز (مش حكم بالركود)", () => {
    expect(stagnantState({ mirrorRows: 0, invoiceRows: 0, invoicesMissing: false })).toBe("loading");
  });
  it("القايمة مش محمّلة ⇒ «مش عارف» بدل «راكد»", () => {
    expect(stagnantState({ mirrorRows: 0, invoiceRows: 0, invoicesMissing: true })).toBe("unknown");
  });
});

/**
 * **«مفيش راكد» مش حكم لما الكمية نفسها مش متسجّلة** (٣٠ ديسمبر ٢٠٢٦، البوابة: جرّبت بذرتين وطلع
 * نفس النص — الشرط القديم كان معلّق على علامة تحميل مش على مصدر الرقم).
 */
describe("أصناف راكدة — الكمية مصدرها معروف؟", () => {
  it("صفر صنف عنده كمية ⇒ «مش عارف» حتى لو الفواتير محمّلة", () => {
    expect(
      stagnantState({ mirrorRows: 10, invoiceRows: 500, invoicesMissing: false, stockCoverage: { known: 0, total: 391 } }),
    ).toBe("unknown");
  });
  it("صنف واحد عنده كمية ⇒ الحكم ممكن (جاهز)", () => {
    expect(
      stagnantState({ mirrorRows: 10, invoiceRows: 500, invoicesMissing: false, stockCoverage: { known: 1, total: 391 } }),
    ).toBe("ready");
  });
  it("قايمة الأصناف نفسها مش نازلة ⇒ «مش عارف»", () => {
    expect(stagnantState({ mirrorRows: 10, invoiceRows: 5, invoicesMissing: false, productsMissing: true })).toBe("unknown");
  });
});
