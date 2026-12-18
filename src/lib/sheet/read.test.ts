import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { parseDelimited, parseXlsx, readSheetFile, sniffDelimiter } from "./read";
import { autoMapping, detectHeader, detectKind, fieldForHeader, normHeader } from "./table";

const sheet = (rows: string[][]) => ({ rows: rows.map((cells, i) => ({ rowNumber: i + 1, cells })) });

function xlsxBytes(): Uint8Array {
  const files: Record<string, Uint8Array> = {
    "xl/workbook.xml": strToU8(
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
    "xl/sharedStrings.xml": strToU8(
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>الاسم</t></si><si><t>الموبايل</t></si><si><t>أحمد علي</t></si></sst>`,
    ),
    "xl/worksheets/sheet1.xml": strToU8(
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
        `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>` +
        `<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>1012345678</v></c></row>` +
        `</sheetData></worksheet>`,
    ),
  };
  return zipSync(files);
}

describe("قراءة الملفات", () => {
  it("تفصل الفاصلة والفواصل العربية والتاب", () => {
    expect(sniffDelimiter("الاسم,الموبايل\nأحمد,0100")).toBe(",");
    expect(sniffDelimiter("الاسم;الموبايل\nأحمد;0100")).toBe(";");
    expect(sniffDelimiter("الاسم\tالموبايل\nأحمد\t0100")).toBe("\t");
  });

  it("تقرأ CSV بعلامات تنصيص وفاصلة جوه النص", () => {
    const rows = parseDelimited('الاسم,العنوان\n"أحمد, علي","شبرا ""الخيمة"""\n');
    expect(rows[0]).toEqual(["الاسم", "العنوان"]);
    expect(rows[1]).toEqual(["أحمد, علي", 'شبرا "الخيمة"']);
  });

  it("تقرأ xlsx بالأسماء المشتركة والأرقام", () => {
    const table = parseXlsx(xlsxBytes());
    expect(table.rows[0]?.cells).toEqual(["الاسم", "الموبايل"]);
    expect(table.rows[1]?.cells).toEqual(["أحمد علي", "1012345678"]);
  });

  it("ترفض ملف xls القديم برسالة بتقول يعمل إيه", async () => {
    const old = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]);
    await expect(readSheetFile(old.buffer, "عملاء.xls")).rejects.toThrow(/xlsx أو csv/);
  });

  it("تقرأ جدول HTML اللي بيتحفظ باسم xls", async () => {
    const html = "<html><body><table><tr><th>الاسم</th><th>السعر</th></tr><tr><td>سكر</td><td>25</td></tr></table></body></html>";
    const table = await readSheetFile(new TextEncoder().encode(html).buffer as ArrayBuffer, "items.xls");
    expect(table.rows[1]?.cells).toEqual(["سكر", "25"]);
  });

  it("ترفض ملف فاضي", async () => {
    await expect(readSheetFile(new ArrayBuffer(0), "x.csv")).rejects.toThrow(/فاضي/);
  });
});

describe("أسماء الأعمدة", () => {
  it("توحّد الهمزات والتشكيل والمسافات", () => {
    expect(normHeader("الاسم  الأول")).toBe("الاسمالاول");
    expect(normHeader("إسم العميل")).toBe("اسمالعميل");
  });

  it("تعرف مرادفات عربية كتير لنفس الحقل", () => {
    expect(fieldForHeader("customers", "اسم العميل")).toBe("name");
    expect(fieldForHeader("customers", "الموبايل")).toBe("phone");
    expect(fieldForHeader("customers", "رقم التليفون")).toBe("phone");
    expect(fieldForHeader("customers", "المديونية")).toBe("opening_balance");
    expect(fieldForHeader("products", "سعر البيع")).toBe("sale_price");
    expect(fieldForHeader("products", "الكمية المتاحة")).toBe("qty");
    expect(fieldForHeader("products", "الباركود")).toBe("code");
  });

  it("تعرف نوع الملف من أعمدته", () => {
    expect(detectKind(["الاسم", "الموبايل", "المديونية"])).toBe("customers");
    expect(detectKind(["اسم الصنف", "سعر البيع", "الكمية"])).toBe("products");
    expect(detectKind(["كلام", "حاجة"])).toBeNull();
  });

  it("تلاقي صف العناوين تحت سطر العنوان", () => {
    const table = sheet([
      ["قائمة العملاء"],
      ["شركة النور"],
      ["الاسم", "الموبايل"],
      ["أحمد", "0100"],
    ]);
    const { headerRow, headers, rows } = detectHeader(table);
    expect(headerRow).toBe(3);
    expect(headers).toEqual(["الاسم", "الموبايل"]);
    expect(rows).toHaveLength(1);
  });

  it("تعمل تخطيط مبدئي من غير تكرار حقل", () => {
    expect(autoMapping(["الاسم", "الموبايل", "ملاحظات", "الهاتف"], "customers")).toEqual([
      "name",
      "phone",
      null,
      null,
    ]);
  });
});
