import { describe, expect, it } from "vitest";
import { productsEmptyMessage } from "./product-search";

describe("رسالة نافذة الأصناف", () => {
  it("نافذة فاضية من غير كتابة ⇒ مش «مفيش صنف بالاسم ده»", () => {
    expect(productsEmptyMessage("").kind).toBe("no-products");
    expect(productsEmptyMessage("   ").kind).toBe("no-products");
  });

  it("كتب اسم ومفيش مطابقة ⇒ «مفيش صنف بالاسم ده»", () => {
    expect(productsEmptyMessage("صنف ح").kind).toBe("no-match");
  });
});
