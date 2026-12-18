import { describe, expect, it } from "vitest";
import { visitsCount } from "./visits-count";

describe("عدّاد الزيارات", () => {
  it("فواتير الفترة مش على الجهاز ⇒ «غير متاح» مش صفر", () => {
    expect(visitsCount(0, true)).toBe("غير متاح");
    expect(visitsCount(7, true)).toBe("غير متاح");
  });
  it("الفواتير موجودة ⇒ الرقم زي ما هو", () => {
    expect(visitsCount(0, false)).toBe("0");
    expect(visitsCount(7, false)).toBe("7");
  });
});
