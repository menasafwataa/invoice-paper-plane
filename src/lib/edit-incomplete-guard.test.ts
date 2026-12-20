import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * حارس «ممنوع الحفظ على فاتورة ناقصة» (٢٠ ديسمبر ٢٠٢٦، مينا على vc182): فاتورة ١٠٧٥٢ فتحت للتعديل
 * بالعنوان والتاريخ والمبلغ، والعميل والبنود فاضيين — والحفظ كان هيمسحهم.
 */
const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("قفل الحفظ على الفاتورة الناقصة", () => {
  it("بيتحسب من العميل والبنود", () => {
    expect(src).toContain("const editMissingParty =");
    expect(src).toContain("const editMissingItems =");
    expect(src).toContain("const editIncomplete =");
  });

  it("كل زرار حفظ معطّل بيه", () => {
    const buttons = src.split("\n").filter((l) => l.includes("onClick={save}"));
    expect(buttons.length).toBeGreaterThan(0);
    for (const line of buttons) expect(line).toContain("disabled={saving || editIncomplete}");
  });

  it("والحارس الأخير جوه save نفسها", () => {
    const at = src.indexOf("const save = async () => {");
    const body = src.slice(at, at + 900);
    expect(body).toContain("if (editIncomplete) {");
    expect(body).toContain("الحفظ مقفول لحد ما تكتمل");
  });

  it("والسبب مكتوب على الشاشة", () => {
    expect(src).toContain("لسه بنقرا الفاتورة — {why}");
  });
});
