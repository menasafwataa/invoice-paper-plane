import { describe, expect, it } from "vitest";
import { saveActionFor } from "./invoice-save-button";

describe("saveActionFor", () => {
  it("المرتجع بيعرض زرار حفظ صريح بدل ما يعدّي على حوار الدفع", () => {
    expect(saveActionFor({ editing: false, isReturn: true, isQuote: false })).toBe("return");
  });

  it("التعديل بيفضل «حفظ التعديلات»", () => {
    expect(saveActionFor({ editing: true, isReturn: false, isQuote: false })).toBe("edit");
  });

  it("عرض السعر بيفضل «حفظ عرض السعر»", () => {
    expect(saveActionFor({ editing: false, isReturn: false, isQuote: true })).toBe("quote");
  });

  it("البيع والشراء من غير تعديل بيسيبوا الحفظ لحوار «دفع»", () => {
    expect(saveActionFor({ editing: false, isReturn: false, isQuote: false })).toBe("none");
  });

  it("التعديل بيفوز على المرتجع لو الاتنين مع بعض", () => {
    expect(saveActionFor({ editing: true, isReturn: true, isQuote: false })).toBe("edit");
  });
});
