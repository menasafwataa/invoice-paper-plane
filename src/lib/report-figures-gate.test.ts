import { describe, expect, it } from "vitest";
import { figuresState } from "./report-figures-gate";

describe("أرقام التقرير قبل البيانات", () => {
  it("صفوف موجودة ⇒ جاهز", () => {
    expect(figuresState({ invoiceRows: 3, invoicesMissing: false, localOnly: false, settled: false })).toBe("ready");
  });
  it("قايمة مش محمّلة ⇒ ناقصة", () => {
    expect(figuresState({ invoiceRows: 0, invoicesMissing: true, localOnly: false, settled: false })).toBe("missing");
  });
  it("قراءة شغالة ومفيش صفوف ⇒ بيتحمّل، مش صفر", () => {
    expect(figuresState({ invoiceRows: 0, invoicesMissing: false, localOnly: false, settled: false })).toBe("pending");
  });
  it("القراءة خلصت ومفيش صفوف ⇒ صفر حقيقي", () => {
    expect(figuresState({ invoiceRows: 0, invoicesMissing: false, localOnly: false, settled: true })).toBe("ready");
  });
  it("الوضع المحلي ⇒ الجهاز هو المصدر، فاضي = فاضي", () => {
    expect(figuresState({ invoiceRows: 0, invoicesMissing: false, localOnly: true, settled: false })).toBe("ready");
  });
});
