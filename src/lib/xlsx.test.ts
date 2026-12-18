import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { toXlsx } from "./xlsx";

/** ملف Excel حقيقي: بيتفتح، وفيه الصفوف اللي على الشاشة، والأرقام أرقام. */
const read = (rows: Array<Array<string | number | null>>) => {
  const zip = unzipSync(toXlsx(rows, "تقارير"));
  const sheet = strFromU8(zip["xl/worksheets/sheet1.xml"]!);
  return { zip, sheet };
};

describe("تصدير xlsx", () => {
  it("الملف فيه الأجزاء اللي Excel محتاجها", () => {
    const { zip } = read([["الاسم", "المبلغ"]]);
    expect(Object.keys(zip).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/_rels/workbook.xml.rels",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
    ]);
    expect(strFromU8(zip["xl/workbook.xml"]!)).toContain('name="تقارير"');
  });

  it("الصفوف والأعمدة زي ما هي، والرقم بيفضل رقم", () => {
    const { sheet } = read([
      ["الصنف", "الكمية", "الإجمالي"],
      ["شاي", 3, 150.5],
    ]);
    expect(sheet).toContain('<t xml:space="preserve">شاي</t>');
    expect(sheet).toContain("<v>3</v>");
    expect(sheet).toContain("<v>150.5</v>");
    // الخلية الفاضية بتفضل موجودة عشان الأعمدة ما تتزحلش
    expect(sheet).toContain('<c r="C1"');
  });

  it("بيحوّل علامات XML لهروب بدل ما يبوّظ الملف", () => {
    const { sheet } = read([["<b> & \"x\""]]);
    expect(sheet).toContain("&lt;b&gt; &amp; &quot;x&quot;");
    expect(sheet).not.toContain("<b>");
  });

  it("الصف الفاضي والخلية الفاضية ما بيكسرش الملف", () => {
    const { sheet } = read([[], ["أ", null, undefined as unknown as null]]);
    expect(sheet).toContain("<sheetData>");
  });
});
