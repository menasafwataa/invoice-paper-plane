import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_UNIT, unitOf } from "./units";

/**
 * **مفيش `undefined` مكان الوحدة** (٣٠ ديسمبر ٢٠٢٦، مينا على ٤٧٧: «الرصيد الحالي: undefined 102»).
 */
describe("وحدة الصنف على الشاشة", () => {
  it("صنف مالوش وحدة ⇒ «قطعة»", () => {
    expect(unitOf({ unit: undefined })).toBe("قطعة");
    expect(unitOf({ unit: null })).toBe("قطعة");
    expect(unitOf({ unit: "" })).toBe("قطعة");
    expect(unitOf({ unit: "   " })).toBe("قطعة");
    expect(unitOf(null)).toBe("قطعة");
    expect(unitOf(undefined)).toBe("قطعة");
    expect(DEFAULT_UNIT).toBe("قطعة");
  });

  it("وحدة مسجّلة بتفضل زي ما هي", () => {
    expect(unitOf({ unit: "كجم" })).toBe("كجم");
    expect(unitOf({ unit: " كرتونة " })).toBe("كرتونة");
  });

  it("شاشة حركة الصنف ما بتحطش `unit` خام مكان الكمية", () => {
    const screen = readFileSync(resolve(__dirname, "../routes/_authenticated/product-movement.tsx"), "utf8");
    expect(screen).not.toContain("selected.unit");
    expect(screen).not.toContain("{p.unit}");
    expect(screen).toContain("unitOf(selected)");
  });
});
