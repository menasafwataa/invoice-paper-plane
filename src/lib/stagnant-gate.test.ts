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
