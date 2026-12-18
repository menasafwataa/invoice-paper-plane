import { describe, expect, it } from "vitest";
import { parseNumber } from "./format";

describe("قراءة الأرقام الملزوقة", () => {
  it("الفاصلة العربية فاصلة آلاف مش كسر", () => {
    expect(parseNumber("٬٥٠٠")).toBe(500);
    expect(parseNumber("٬1٬500")).toBe(1500);
    expect(parseNumber("1٬500")).toBe(1500);
  });
  it("الفاصلة اللاتينية زي ما هي", () => {
    expect(parseNumber("1,500")).toBe(1500);
    expect(parseNumber(",500")).toBe(500);
    expect(parseNumber("1.5")).toBe(1.5);
  });
});
