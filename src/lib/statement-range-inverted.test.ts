import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **فترة مقلوبة ما تتقبلش كإجابة** (٣٠ ديسمبر ٢٠٢٦، عيب ٣١): «من ٣٠/١٢» و«إلى ٠١/١٢» كانوا بيعرضوا
 * «مفيش حركات» كأنه الحقيقة، بدل ما يقول إن الفترة نفسها غلط.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/statement.$kind.$id.tsx"), "utf8");

describe("كشف الحساب: ترتيب التواريخ", () => {
  it("الفترة المقلوبة محسوبة", () => {
    expect(SRC).toContain("const rangeInverted = !!from && !!to && from > to;");
  });

  it("وفيها سطر بيقولها، و«مفيش حركات» مش بتظهر معاها", () => {
    expect(SRC).toContain("التاريخ «من» بعد التاريخ «إلى»");
    expect(SRC).toContain("rows.length === 0 && !rangeInverted");
  });
});
