import { describe, expect, it } from "vitest";
import { buildLabelOf } from "./build-info";

/**
 * **الهاش لوحده مش كفاية** (٢٧ ديسمبر ٢٠٢٦): الشاشة قالت `daf8dec` على باندل `index-7qgPLxC5.js`
 * لأن الصفحة كانت محمّلة من نشر أقدم. السطر بقى فيه اسم الباندل الشغال جنب الهاش.
 */
describe("سطر البناء", () => {
  it("الهاش واسم الباندل مع بعض", () => {
    expect(buildLabelOf("1.9.399 · daf8dec", "/assets/index-7qgPLxC5.js")).toBe("1.9.399 · daf8dec · index-7qgPLxC5.js");
  });

  it("بلا باندل: الهاش لوحده", () => {
    expect(buildLabelOf("1.9.399 · daf8dec", "unknown")).toBe("1.9.399 · daf8dec");
    expect(buildLabelOf("1.9.399 · daf8dec", null)).toBe("1.9.399 · daf8dec");
  });

  it("بلا هاش: الباندل لوحده", () => {
    expect(buildLabelOf("", "/assets/index-B4pIMrhY.js")).toBe("index-B4pIMrhY.js");
  });
});
