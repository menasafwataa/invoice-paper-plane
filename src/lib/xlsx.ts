import { zipSync, strToU8 } from "fflate";
import { toast } from "sonner";
import { blobToBase64, isNativeApp, nativeCall } from "@/lib/native-bridge";
import { t } from "@/lib/i18n";
import { featureUnlocked } from "@/lib/license";

/**
 * ملف Excel حقيقي (`.xlsx`) من الصفوف اللي على الشاشة.
 *
 * مفيش مكتبة زيادة: الملف مضغوط عادي جواه XML، و`fflate` موجودة في المشروع. النصوص بتتكتب
 * inline strings عشان الملف يبقى جزء واحد ومفيش جدول نصوص مشترك يتلغبط.
 *
 * القاعدة: اللي بيتصدّر هو **كل الصفوف بعد الفلاتر** — نفس الفلاتر ونفس الأعمدة اللي على الشاشة،
 * مش الجدول كله ومش الصفحة المعروضة بس: الشاشة بترسم ٥٠ صف وباقيها بـ«عرض المزيد»، والملف بيطلع
 * كل المفلتر.
 */

const esc = (v: string) =>
  v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

const colName = (i: number): string => {
  let n = i + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

/** الرقم بيفضل رقم في الإكسل (بيتحسب)، والنص بيفضل نص. */
const cell = (v: string | number | null | undefined, ref: string): string => {
  if (v == null || v === "") return `<c r="${ref}"/>`;
  if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
};

export function toXlsx(rows: Array<Array<string | number | null | undefined>>, sheetName = "Sheet1"): Uint8Array {
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const body = rows
    .map((row, ri) => {
      const cells = Array.from({ length: width }, (_, ci) => cell(row[ci], `${colName(ci)}${ri + 1}`)).join("");
      return `<row r="${ri + 1}">${cells}</row>`;
    })
    .join("");
  const safeSheet = esc(sheetName).slice(0, 31) || "Sheet1";
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${safeSheet}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
  return zipSync({
    "[Content_Types].xml": strToU8(contentTypes),
    "_rels/.rels": strToU8(rootRels),
    "xl/workbook.xml": strToU8(workbook),
    "xl/_rels/workbook.xml.rels": strToU8(wbRels),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  });
}

/**
 * تنزيل/مشاركة الملف. نفس مسار الـCSV: في تطبيق الأندرويد مفيش تحميل من الـWebView، فبيطلع من
 * شيت المشاركة بتاع التطبيق؛ وفي المتصفح بينزل عادي.
 */
export async function downloadXlsx(
  filename: string,
  rows: Array<Array<string | number | null | undefined>>,
  sheetName = "Sheet1",
): Promise<"shared" | "downloaded" | "failed"> {
  // التصدير ميزة مدفوعة، والقفل هنا في مسار التصدير نفسه: أي شاشة بتنادي التصدير بتمشي من هنا،
  // فمفيش زرار يفلت من القفل لو الشاشة اتنسيت.
  if (!featureUnlocked("advancedReports")) {
    toast.error(t("تصدير Excel بيتفتح بالتفعيل — من الإعدادات."));
    return "failed";
  }
  const name = filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`;
  const bytes = toXlsx(rows, sheetName);
  const file = new File([bytes as BlobPart], name, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

  if (isNativeApp()) {
    try {
      await nativeCall("sharePdf", {
        base64: await blobToBase64(file),
        name,
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        title: name,
      });
      return "shared";
    } catch {
      toast.error(t("تعذر فتح المشاركة. حاول تاني."));
      return "failed";
    }
  }

  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return "downloaded";
}
