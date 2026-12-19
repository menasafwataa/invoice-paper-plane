import { unzipSync } from "fflate";
import type { SheetRow, SheetTable } from "./table";

/**
 * قراءة ملف Excel أو CSV على الجهاز نفسه: من غير رفع ومن غير مكتبات زيادة.
 * بيفهم xlsx (اللي هو ملف مضغوط جواه XML)، وcsv بكل الفواصل الشائعة،
 * وجداول HTML اللي برامج المحاسبة القديمة بتصدّرها باسم xls.
 */

const MAX_ROWS = 20000;

const EMPTY: SheetTable = { rows: [] };

function tableFromMatrix(matrix: string[][], numbers?: number[]): SheetTable {
  const rows: SheetRow[] = matrix.map((cells, i) => ({ rowNumber: numbers?.[i] ?? i + 1, cells }));
  return { rows };
}

/** يرجّع نص الملف: UTF-8 لو سليم، والصفحة العربية القديمة (windows-1256) لو الملف فعلاً منها. */
function decodeText(bytes: Uint8Array): string {
  // **بايت واحد تالف ما يقلبش الملف كله**: أي فشل في UTF-8 كان بيحوّل الملف لwindows-1256،
  // فملف عربي سليم فيه بايت واحد غلط كان بيتقري كله «ط§ظ„ط§ط³ظ…» والأسماء بتتسجل كده
  // (١٨ ديسمبر ٢٠٢٦). بقى: UTF-8 غير قاطع الأول، والتحويل لـ1256 بس لما UTF-8 يسيب حروف
  // مكسورة كتير (أكثر من ١٪) — يعني الملف مش UTF-8 من الأصل.
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  const len = utf8.length || 1;
  const broken = (utf8.match(/\ufffd/g) ?? []).length;
  // **علامات «UTF-8 أصله 1256»**: ملف عربي بصيغة 1256 لما يتقرا UTF-8 بيطلع حروف عربية
  // متقطعة مع علامات لاتينية/ترقيم (§ „ … ³) — مش حروف مكسورة. الملف السليم اللي فيه بايت
  // واحد غلط بيطلع حرف مكسور واحد بس. عشان كده بنشوف الاتنين.
  const mojibake = (utf8.match(/[\u0080-\u00BF\u201A-\u203A]/g) ?? []).length;
  const looksLegacy = mojibake / len > 0.15;
  if (broken / len <= 0.1 && !looksLegacy) return utf8;
  try {
    const legacy = new TextDecoder("windows-1256").decode(bytes);
    const legacyBroken = (legacy.match(/\ufffd/g) ?? []).length;
    return legacyBroken < broken || looksLegacy ? legacy : utf8;
  } catch {
    return utf8;
  }
}

/** أول بايتات الملف، كنص، بعد شيل BOM والمسافات. */
function head(bytes: Uint8Array): string {
  const slice = bytes.slice(0, 400);
  return new TextDecoder("utf-8").decode(slice).replace(/^\ufeff/, "").trimStart().toLowerCase();
}

function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function isOldXls(bytes: Uint8Array): boolean {
  return bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
}

/** فاصل الأعمدة الأكثر استخداماً في أول الصفوف (بره علامات التنصيص). */
export function sniffDelimiter(text: string): string {
  const candidates = [",", ";", "\t", "|"];
  const lines = text.split(/\r?\n/).slice(0, 25);
  const score = new Map<string, number>(candidates.map((c) => [c, 0]));
  for (const line of lines) {
    if (!line.trim()) continue;
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (ch === '"') inQuotes = !inQuotes;
      else if (!inQuotes && score.has(ch)) score.set(ch, (score.get(ch) ?? 0) + 1);
    }
  }
  let best = ",";
  let bestScore = 0;
  for (const [d, s] of score) {
    if (s > bestScore) {
      best = d;
      bestScore = s;
    }
  }
  return bestScore === 0 ? "," : best;
}

/** CSV بقواعد RFC 4180: علامات تنصيص، "" جوه النص، وفواصل سطرين. */
export function parseDelimited(text: string, delimiter?: string): string[][] {
  return parseDelimitedWithLines(text, delimiter).cells;
}

/**
 * نفس القراءة، ومعاها رقم السطر الحقيقي في الملف لكل صف.
 *
 * **الرقم كان `i+1` بعد ما الصفوف الفاضية تتشال**: ٥ سطور فيهم ٢ فاضيين كانوا يطلعوا ١،٢،٣ —
 * ورسالة الخطأ تدل على سطر غلط (١٨ ديسمبر ٢٠٢٦).
 */
export function parseDelimitedWithLines(text: string, delimiter?: string): { cells: string[][]; lines: number[] } {
  const body = text.replace(/^\ufeff/, "");
  const d = delimiter ?? sniffDelimiter(body);
  const rows: string[][] = [];
  const lines: number[] = [];
  let line = 1;
  let rowLine = 1;
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.trim() === "") {
      inQuotes = true;
      cell = "";
      continue;
    }
    if (ch === d) {
      row.push(cell);
      cell = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && body[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      lines.push(rowLine);
      row = [];
      cell = "";
      line++;
      rowLine = line;
      continue;
    }
    cell += ch;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
    lines.push(rowLine);
  }
  const keep = rows.map((r) => r.some((c) => c.trim() !== ""));
  return { cells: rows.filter((_, i) => keep[i]), lines: lines.filter((_, i) => keep[i]) };
}

function colIndex(ref: string): number {
  const letters = /^([A-Za-z]+)/.exec(ref)?.[1]?.toUpperCase() ?? "";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(n - 1, 0);
}

function textOf(el: Element): string {
  return Array.from(el.getElementsByTagName("t"))
    .map((t) => t.textContent ?? "")
    .join("");
}

/** خلية في xlsx: رقم، أو نص مشترك، أو نص مكتوب جوه الخلية، أو نص معادلة. */
function xlsxCell(cell: Element, shared: string[]): string {
  const type = cell.getAttribute("t");
  if (type === "inlineStr") {
    const is = cell.getElementsByTagName("is")[0];
    return is ? textOf(is) : "";
  }
  const v = cell.getElementsByTagName("v")[0]?.textContent ?? "";
  if (type === "s") return shared[Number(v)] ?? "";
  if (type === "b") return v === "1" ? "1" : "0";
  if (type === "e") return "";
  if (type === "str") return v;
  if (v !== "" && Number.isFinite(Number(v))) {
    const n = Number(v);
    // الأرقام في Excel بتتخزن 1012345678.0 — من غير كسر عشري لو مش محتاجه.
    return Number.isInteger(n) ? String(n) : String(v);
  }
  return v;
}

export function parseXlsx(bytes: Uint8Array): SheetTable {
  const files = unzipSync(bytes);
  const decoder = new TextDecoder("utf-8");
  const get = (path: string): string | null => {
    const entry = files[path];
    return entry ? decoder.decode(entry) : null;
  };
  const xml = (text: string) => new DOMParser().parseFromString(text, "application/xml");

  const shared: string[] = [];
  const sharedXml = get("xl/sharedStrings.xml");
  if (sharedXml) {
    const doc = xml(sharedXml);
    for (const si of Array.from(doc.getElementsByTagName("si"))) shared.push(textOf(si));
  }

  let sheetPath: string | null = null;
  const wb = get("xl/workbook.xml");
  const rels = get("xl/_rels/workbook.xml.rels");
  if (wb && rels) {
    const first = xml(wb).getElementsByTagName("sheet")[0];
    const rid =
      first?.getAttribute("r:id") ??
      first?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ??
      null;
    if (rid) {
      for (const rel of Array.from(xml(rels).getElementsByTagName("Relationship"))) {
        if (rel.getAttribute("Id") !== rid) continue;
        const target = rel.getAttribute("Target") ?? "";
        if (!target) break;
        sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
        break;
      }
    }
  }
  if (!sheetPath || !files[sheetPath]) {
    const found = Object.keys(files).find((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
    sheetPath = found ?? null;
  }
  if (!sheetPath) throw new Error("الملف مضغوط بس مش ملف Excel — مفيش ورقة جواه.");
  // **مش أول ورقة بالضرورة**: ملف فيه ورقة «تعليمات» أو «ملخص» الأول كان بيتقرا منها
  // («الورقة فاضية» أو أعمدة غلط). بنقرا كل الأوراق وناخد اللي فيها صفوف أكتر — ورقة
  // البيانات هي اللي بتبقى أطول (١٨ ديسمبر ٢٠٢٦).
  const allSheets = Object.keys(files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const order = [sheetPath, ...allSheets.filter((p) => p !== sheetPath)];
  let best: SheetTable | null = null;
  for (const path of order) {
    const sheetXml = get(path);
    if (!sheetXml) continue;
    let table: SheetTable;
    try {
      table = tableOfSheet(sheetXml, shared, xml);
    } catch {
      continue;
    }
    if (!best || table.rows.length > best.rows.length) best = table;
  }
  if (!best) throw new Error("مش لاقي ورقة البيانات جوه الملف.");
  return best;
}

/** صفوف ورقة واحدة في ملف xlsx، بأرقام سطورها الحقيقية. */
function tableOfSheet(sheetXml: string, shared: string[], xml: (text: string) => Document): SheetTable {
  const matrix: string[][] = [];
  const numbers: number[] = [];
  let n = 0;
  for (const rowEl of Array.from(xml(sheetXml).getElementsByTagName("row"))) {
    n++;
    const cells: string[] = [];
    for (const cell of Array.from(rowEl.getElementsByTagName("c"))) {
      const ref = cell.getAttribute("r");
      const idx = ref ? colIndex(ref) : cells.length;
      while (cells.length < idx) cells.push("");
      cells[idx] = xlsxCell(cell, shared);
    }
    if (cells.some((c) => c.trim() !== "")) {
      matrix.push(cells);
      // رقم الصف الحقيقي من الملف (r)، مش ترتيب الصفوف بعد شيل الفاضي.
      const r = Number(rowEl.getAttribute("r"));
      numbers.push(Number.isFinite(r) && r > 0 ? r : n);
    }
    if (matrix.length > MAX_ROWS) throw new Error(`الملف فيه أكتر من ${MAX_ROWS} صف — قسّمه على ملفين.`);
  }
  return tableFromMatrix(matrix, numbers);
}

/** جدول HTML (اللي بيتحفظ باسم xls من برامج كتير). */
export function parseHtmlTable(text: string): SheetTable {
  const doc = new DOMParser().parseFromString(text, "text/html");
  const tables = Array.from(doc.getElementsByTagName("table"));
  if (tables.length === 0) throw new Error("الملف HTML بس مفيهوش جدول.");
  let best: HTMLTableElement | null = null;
  let bestRows = 0;
  for (const t of tables) {
    const n = t.getElementsByTagName("tr").length;
    if (n > bestRows) {
      best = t;
      bestRows = n;
    }
  }
  const matrix: string[][] = [];
  const numbers: number[] = [];
  // **الخلايا بترتيبها في السطر، والمدموجة بتاخد عرضها**: كان `td` كلها بتتجمع قبل `th`،
  // و`colspan/rowspan` بيتجاهلوا — فالرصيد يتقرا من عمود تاني في جداول برامج المحاسبة
  // (١٨ ديسمبر ٢٠٢٦).
  let carry: number[] = [];
  let line = 0;
  for (const tr of Array.from(best?.getElementsByTagName("tr") ?? [])) {
    line++;
    const els = Array.from(tr.children).filter((c) => c.tagName === "TD" || c.tagName === "TH");
    if (els.length === 0) continue;
    const cells: string[] = [];
    const next: number[] = [];
    const push = (text: string, colspan: number, rowspan: number) => {
      const col = cells.length;
      cells.push(text);
      for (let k = 1; k < colspan; k++) cells.push("");
      if (rowspan > 1) next[col] = rowspan - 1;
    };
    for (const el of els) {
      // خلية محجوزة من rowspan في سطر فوق: بتاخد مكانها فاضية عشان الأعمدة ما تتزحلقش.
      while ((carry[cells.length] ?? 0) > 0) cells.push("");
      const span = (name: string) => Math.max(1, Math.min(50, Number((el as Element).getAttribute(name) ?? 1) || 1));
      push((el.textContent ?? "").replace(/\s+/g, " ").trim(), span("colspan"), span("rowspan"));
    }
    carry = next;
    matrix.push(cells);
    numbers.push(line);
  }
  return tableFromMatrix(matrix, numbers);
}

/** عدّ أسطر النص بسرعة (من غير بناء الصفوف). */
export function countLines(text: string): number {
  let n = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/** الدالة اللي الشاشة بتنادي: بايتات الملف ← صفوف وعناوين. */
export async function readSheetFile(buf: ArrayBuffer, fileName = ""): Promise<SheetTable> {
  const bytes = new Uint8Array(buf);
  if (bytes.length === 0) throw new Error("الملف فاضي (0 بايت). نزّله من واتساب الأول وجرّب تاني.");

  if (isOldXls(bytes)) {
    throw new Error(
      `الملف "${fileName}" بصيغة Excel القديمة (xls). افتحه في Excel أو Google Sheets واعمله «حفظ باسم» بصيغة xlsx أو csv، وارفعه تاني.`,
    );
  }

  if (isZip(bytes)) {
    const table = parseXlsx(bytes);
    if (table.rows.length === 0) throw new Error("الملف فيه ورقة فاضية — مفيش بيانات.");
    return table;
  }

  const text = decodeText(bytes);
  const start = text.replace(/^\ufeff/, "").trimStart().toLowerCase();
  if (start.startsWith("<")) {
    if (start.includes("<table")) return parseHtmlTable(text);
    if (start.startsWith("<?xml")) {
      // xlsx اللي اتفتح بالغلط، أو ملف XML مش جدول.
      throw new Error("ده ملف XML مش جدول — ابعتهولنا ونضيف دعمه.");
    }
    return parseHtmlTable(text);
  }

  // **الفحص قبل القراءة الكاملة**: الملف كان بيتقري كله في الذاكرة وبعدها يترفض بـ«٢٠ ألف صف»
  // (١٨ ديسمبر ٢٠٢٦). عدّ الأسطر الأول بيرفض الملف الكبير قبل ما يتفك.
  if (countLines(text) > MAX_ROWS + 100) {
    throw new Error(`الملف فيه أكتر من ${MAX_ROWS} صف — قسّمه على ملفين.`);
  }
  const matrix = parseDelimitedWithLines(text);
  if (matrix.cells.length === 0) throw new Error("مفيش صفوف في الملف — اتأكد إن فيه بيانات.");
  if (matrix.cells.length > MAX_ROWS) throw new Error(`الملف فيه أكتر من ${MAX_ROWS} صف — قسّمه على ملفين.`);
  return tableFromMatrix(matrix.cells, matrix.lines);
}

export { EMPTY };
