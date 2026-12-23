/**
 * **كشف الحساب PDF بنص حقيقي، مش صورة** (٢٢ ديسمبر ٢٠٢٦).
 *
 * الكشف كان بيتصدّر صورة لكل صفحة (١٤٤٠×٢٣٨٠ JPEG). النتيجة: ٤٫١ ميجا لـ١٣ صفحة، النص مش
 * قابل للبحث ولا للنسخ، والملف بيتحوّل base64 ويمشي على جسر التطبيق — ٥٫٥ ميجا نص على عملية
 * قريبة من حد الذاكرة، فالشيت بيرجع فشل والزرار يفتح واتساب من غير الملف.
 *
 * هنا الورقة بتتكتب **نص**: نفس الجدول، خط عربي مدمج، والملف بيطلع بالكيلوبايتات.
 */
import { latinDigits } from "./format";

export interface StatementPdfRow {
  date?: string | null;
  label: string;
  debit?: number | string | null;
  credit?: number | string | null;
  balance?: number | string | null;
  /** سطر عنوان جوه الجدول (زي «حركات الفترة») مش حركة. */
  info?: boolean;
}

export interface StatementPdfMeta {
  title: string;
  subtitle?: string | null;
  storeName?: string | null;
  /** الرصيد الختامي، والكلمة اللي جنبه («لنا»/«علينا») لو فيه. */
  balance?: number | null;
  balanceSide?: string | null;
  currency?: string | null;
}


/**
 * **السطر المخلوط عربي وأرقام بيتكتب أجزاء** (٢٢ ديسمبر ٢٠٢٦): محرّك العربية في jsPDF بيقلب السطر
 * كله، فالتاريخين في «من 01-12-2026 إلى 22-12-2026» طلعوا متبدّلين. الحل: الأرقام تتكتب لوحدها
 * (مش بتتقلب) والعربي لوحده، وكل جزء بيتحط على شمال اللي قبله.
 */
function splitRuns(text: string): string[] {
  const out: string[] = [];
  const re = /[0-9\u0660-\u0669][0-9\u0660-\u0669.,:/\-]*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[0]);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out.filter((r) => r.trim() !== "");
}

const FONT_FILE = "/fonts/plex-arabic.ttf";
const FONT_NAME = "PlexArabic";

let cachedFont: string | null = null;

/** الخط مرة واحدة، ومن الجهاز نفسه: مفيش شبكة في مسار توليد الملف. */
async function fontBase64(override?: string): Promise<string> {
  if (override) return override;
  if (cachedFont) return cachedFont;
  const response = await fetch(FONT_FILE);
  if (!response.ok) throw new Error("font missing");
  const buffer = await response.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  cachedFont = btoa(binary);
  return cachedFont;
}

const money = (value: number | string | null | undefined, currency?: string | null): string => {
  if (value === null || value === undefined || value === "") return "";
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return "";
  return `${latinDigits(n.toFixed(2))}${currency ? ` ${currency}` : ""}`;
};

/** الورقة نفسها كبايتس — للقياس والاختبار (الملف بيتلف منها). */
export async function statementPdfBytes(
  rows: StatementPdfRow[],
  meta: StatementPdfMeta,
  fontOverride?: string,
): Promise<ArrayBuffer> {
  const doc = await buildStatementDoc(rows, meta, fontOverride);
  return doc.output("arraybuffer") as ArrayBuffer;
}

export async function statementPdfFile(
  rows: StatementPdfRow[],
  meta: StatementPdfMeta,
  fileName: string,
  fontOverride?: string,
): Promise<File> {
  const bytes = await statementPdfBytes(rows, meta, fontOverride);
  return new File([bytes], fileName, { type: "application/pdf" });
}

async function buildStatementDoc(rows: StatementPdfRow[], meta: StatementPdfMeta, fontOverride?: string) {
  const { jsPDF } = await import("jspdf");
  const font = await fontBase64(fontOverride);
  const doc = new jsPDF({ unit: "pt", format: "a4", compress: true });
  doc.addFileToVFS("plex-arabic.ttf", font);
  doc.addFont("plex-arabic.ttf", FONT_NAME, "normal");
  doc.setFont(FONT_NAME, "normal");

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const right = pageW - 36;
  const left = 36;
  const bottom = pageH - 48;

  // أعمدة الجدول: التاريخ (يمين) · البيان · مدين · دائن · الرصيد (شمال).
  const colDate = right;
  const colLabel = right - 78;
  const colDebit = left + 210;
  const colCredit = left + 120;
  const colBalance = left;

  /** سطر من اليمين للشمال: كل جزء على شمال اللي قبله. */
  const rtl = (text: string, rightX: number, atY: number, size: number, color?: [number, number, number]) => {
    doc.setFontSize(size);
    if (color) doc.setTextColor(color[0], color[1], color[2]);
    let cursor = rightX;
    for (const run of splitRuns(text)) {
      doc.text(run, cursor, atY, { align: "right" });
      cursor -= doc.getTextWidth(run) + 4;
    }
    if (color) doc.setTextColor(31, 45, 45);
  };

  let y = 52;
  rtl(meta.title, right, y, 15);
  y += 18;
  if (meta.subtitle) {
    rtl(meta.subtitle, right, y, 9);
    y += 13;
  }
  if (meta.storeName) {
    doc.setFontSize(9);
    doc.text(meta.storeName, left, 52, { align: "left" });
  }

  const drawHead = () => {
    doc.setFillColor(29, 116, 113);
    doc.rect(left, y - 11, right - left, 18, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(9);
    doc.text("التاريخ", colDate - 4, y, { align: "right" });
    doc.text("البيان", colLabel - 4, y, { align: "right" });
    doc.text("مدين", colDebit, y, { align: "left" });
    doc.text("دائن", colCredit, y, { align: "left" });
    doc.text("الرصيد", colBalance, y, { align: "left" });
    doc.setTextColor(31, 45, 45);
    y += 18;
  };
  drawHead();

  const clip = (text: string, width: number): string => {
    let out = text;
    while (out.length > 4 && doc.getTextWidth(out) > width) out = out.slice(0, -1);
    return out === text ? out : `${out}…`;
  };

  for (const row of rows) {
    if (y > bottom) {
      doc.addPage();
      y = 52;
      drawHead();
    }
    doc.setFontSize(8.5);
    if (row.info) {
      doc.setTextColor(93, 107, 107);
      rtl(clip(row.label, right - left - 8), colLabel, y, 8.5);
      doc.setTextColor(31, 45, 45);
    } else {
      if (row.date) doc.text(latinDigits(row.date), colDate, y, { align: "right" });
      rtl(clip(row.label, 250), colLabel, y, 8.5);
      const debit = money(row.debit, null);
      const credit = money(row.credit, null);
      const balance = money(row.balance, null);
      if (debit) doc.text(debit, colDebit, y, { align: "left" });
      if (credit) doc.text(credit, colCredit, y, { align: "left" });
      if (balance) doc.text(balance, colBalance, y, { align: "left" });
    }
    y += 15;
  }

  if (meta.balance !== null && meta.balance !== undefined) {
    y += 6;
    doc.setDrawColor(217, 222, 222);
    doc.line(left, y - 12, right, y - 12);
    doc.setFontSize(11);
    const side = meta.balanceSide ? ` ${meta.balanceSide}` : "";
    rtl(`الرصيد ${latinDigits(Number(meta.balance).toFixed(2))}${meta.currency ? ` ${meta.currency}` : ""}${side}`, right, y, 11);
  }

  return doc;
}
