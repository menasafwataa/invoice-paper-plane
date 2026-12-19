/**
 * أعمدة ملف Excel/CSV: أسماؤها بالعربي وبالإنجليزي، ومطابقتها بحقول التطبيق.
 * الملف نفسه بيتقري في read.ts، والخطة (جديد/تحديث) في plan.ts.
 */

export type SheetKind = "customers" | "suppliers" | "products";

/** صف من الملف كما هو، ورقمه الحقيقي في الشيت (يبدأ من ١) عشان رسالة الخطأ تدله على مكانه. */
export interface SheetRow {
  rowNumber: number;
  cells: string[];
}

export interface SheetTable {
  rows: SheetRow[];
}

export interface FieldDef {
  key: string;
  label: string;
  /** أسماء الأعمدة اللي بتتقري كده (بتتوحّد قبل المقارنة). */
  synonyms: string[];
  /** وزن العمود في تخمين نوع الملف: كام أعرف من الاسم والموبايل إن ده ملف عملاء. */
  weight: number;
  required?: boolean;
  /** المالك أو المدير بس اللي بيحدده — المندوب بيتسجل صفر. */
  adminOnly?: boolean;
}

const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

/** توحيد اسم العمود: يشيل التشكيل والهمزات والمسافات وعلامات الترقيم. */
export function normHeader(raw: string): string {
  return String(raw ?? "")
    .replace(DIACRITICS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[\u200b-\u200f\ufeff]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

const PARTY_NAME = ["الاسم", "اسم", "اسم العميل", "العميل", "عميل", "اسم المورد", "المورد", "مورد", "اسم الحساب", "الحساب", "اسم الطرف", "الطرف", "البيان", "اسم التاجر", "التاجر", "customer", "client", "account", "party", "name"];

const CUSTOMER_FIELDS: FieldDef[] = [
  { key: "name", label: "الاسم", synonyms: PARTY_NAME, weight: 1, required: true },
  { key: "phone", label: "الموبايل", weight: 3, synonyms: ["الموبايل", "موبايل", "تليفون", "التليفون", "هاتف", "الهاتف", "جوال", "الجوال", "رقم الموبايل", "رقم التليفون", "رقم الهاتف", "موبايل العميل", "تليفون العميل", "phone", "mobile", "tel", "telephone", "whatsapp", "phone number"] },
  { key: "code", label: "الكود", weight: 1, synonyms: ["الكود", "كود", "كود الحساب", "رقم الحساب", "كود العميل", "كود المورد", "رقم العميل", "code", "account code"] },
  { key: "address", label: "العنوان", weight: 2, synonyms: ["العنوان", "عنوان", "العنوان بالتفصيل", "address"] },
  { key: "opening_balance", label: "الرصيد الافتتاحي", weight: 3, adminOnly: true, synonyms: ["الرصيد", "رصيد", "الرصيد الافتتاحي", "رصيد افتتاحي", "المديونية", "مديونية", "الرصيد السابق", "رصيد سابق", "المستحق", "الرصيد المستحق", "balance", "opening balance", "due", "outstanding"] },
  { key: "credit_limit", label: "حد الائتمان", weight: 2, adminOnly: true, synonyms: ["حد الائتمان", "حد الدين", "اقصى مديونية", "سقف المديونية", "الحد الاقصى", "credit limit", "limit"] },
];

const PRODUCT_FIELDS: FieldDef[] = [
  { key: "name", label: "اسم الصنف", synonyms: ["الاسم", "اسم", "اسم الصنف", "الصنف", "صنف", "البيان", "اسم المنتج", "المنتج", "منتج", "اسم الدوا", "الدوا", "item", "item name", "product", "product name", "description", "name"], weight: 1, required: true },
  { key: "code", label: "الكود", weight: 1, synonyms: ["الكود", "كود", "كود الصنف", "باركود", "الباركود", "رقم الصنف", "كود المنتج", "sku", "barcode", "code", "item code"] },
  { key: "unit", label: "الوحدة", weight: 2, synonyms: ["الوحدة", "وحده", "وحدة القياس", "unit", "uom"] },
  { key: "sale_price", label: "سعر البيع", weight: 3, synonyms: ["سعر البيع", "سعر بيع", "سعر", "السعر", "سعر الوحدة", "سعر الجمهور", "سعر القطاعي", "سعر الجملة", "سعر البيع للوحدة", "price", "sale price", "sell price", "unit price"] },
  { key: "cost_price", label: "سعر الشراء", weight: 2, synonyms: ["سعر الشراء", "شراء", "التكلفة", "تكلفة", "سعر التكلفة", "سعر الشراء للوحدة", "cost", "cost price", "purchase price"] },
  { key: "qty", label: "الكمية", weight: 2, synonyms: ["الكمية", "كميه", "المخزون", "الرصيد", "رصيد المخزون", "الكمية المتاحة", "كمية المخزون", "رصيد", "qty", "quantity", "stock", "on hand", "balance"] },
  { key: "min_qty", label: "حد الطلب", weight: 2, synonyms: ["حد الطلب", "الحد الادنى", "اقل كمية", "حد التوريد", "min", "min qty", "reorder", "reorder point"] },
  { key: "unit2_name", label: "الوحدة الثانية", weight: 1, synonyms: ["الوحدة الثانية", "وحدة ثانية", "الوحدة الكبرى", "الوحدة الفرعية", "الوحدة الكبيرة"] },
  { key: "unit2_factor", label: "معامل الوحدة الثانية", weight: 1, synonyms: ["معامل التحويل", "معامل الوحدة", "كم وحدة", "عدد الوحدات في الكبرى", "الوحدة الثانية = كم"] },
  { key: "unit2_price", label: "سعر الوحدة الثانية", weight: 1, synonyms: ["سعر الوحدة الثانية", "سعر الكرتونة", "سعر الوحدة الكبرى"] },
  { key: "category", label: "القسم", weight: 1, synonyms: ["القسم", "قسم", "المجموعة", "التصنيف", "الفئة", "category", "group", "class"] },
];

export function fieldsFor(kind: SheetKind): FieldDef[] {
  return kind === "products" ? PRODUCT_FIELDS : CUSTOMER_FIELDS;
}

/** العمود ده بيقابل أنهي حقل؟ مطابقة تامة الأول، وبعدها أطول اسم جوه اسم العمود. */
export function fieldForHeader(kind: SheetKind, header: string): string | null {
  const h = normHeader(header);
  if (!h) return null;
  const fields = fieldsFor(kind);
  for (const f of fields) {
    if (f.synonyms.some((s) => normHeader(s) === h)) return f.key;
  }
  let best: { key: string; len: number } | null = null;
  for (const f of fields) {
    for (const s of f.synonyms) {
      const n = normHeader(s);
      if (n.length >= 4 && h.includes(n) && (!best || n.length > best.len)) best = { key: f.key, len: n.length };
    }
  }
  return best?.key ?? null;
}

export function labelFor(kind: SheetKind, key: string): string {
  return fieldsFor(kind).find((f) => f.key === key)?.label ?? key;
}

/** تخمين نوع الملف من عناوينه: عملاء ولا أصناف؟ null يعني اسأله. */
export function detectKind(headers: string[]): SheetKind | null {
  const score = (kind: SheetKind) => {
    const seen = new Set<string>();
    let total = 0;
    for (const h of headers) {
      const key = fieldForHeader(kind, h);
      if (key && !seen.has(key)) {
        seen.add(key);
        total += fieldsFor(kind).find((f) => f.key === key)?.weight ?? 0;
      }
    }
    return total;
  };
  const customers = score("customers");
  const products = score("products");
  if (customers === 0 && products === 0) return null;
  if (products > customers) return "products";
  if (customers > products) return "customers";
  return null;
}

/**
 * أي صف فيه العناوين؟ ملفات البرامج القديمة بتحط عنوان أو اسم الشركة فوق الجدول،
 * فبندور في أول ٣٠ صف على الصف اللي فيه أكتر أعمدة معروفة.
 */
export function detectHeader(table: SheetTable): { headerRow: number; headers: string[]; rows: SheetRow[] } {
  // **العناوين مش بالضرورة في أول ١٢ صف**: ملفات فيها عنوان شركة وتاريخ وملاحظات فوق الجدول
  // كانت بتتقرا «العناوين في صف ١» وكل الكلام اللي فوق يدخل كأنه بيانات (١٨ ديسمبر ٢٠٢٦).
  const limit = Math.min(table.rows.length, 30);
  let bestIdx = -1;
  let bestScore = 0;
  for (let i = 0; i < limit; i++) {
    const cells = table.rows[i]?.cells ?? [];
    const seen = new Set<string>();
    let s = 0;
    for (const c of cells) {
      const k = fieldForHeader("customers", c) ?? fieldForHeader("products", c);
      if (k && !seen.has(k)) {
        seen.add(k);
        s++;
      }
    }
    if (s > bestScore) {
      bestScore = s;
      bestIdx = i;
    }
  }
  const idx = bestScore >= 1 ? bestIdx : 0;
  const headers = (table.rows[idx]?.cells ?? []).map((c) => c.trim());
  return { headerRow: table.rows[idx]?.rowNumber ?? 1, headers, rows: table.rows.slice(idx + 1) };
}

/** تخطيط مبدئي: كل عمود للي بيفهمه، والمستخدم يعدّل لو العنوان غامض. */
export function autoMapping(headers: string[], kind: SheetKind): Array<string | null> {
  const used = new Set<string>();
  return headers.map((h) => {
    const key = fieldForHeader(kind, h);
    if (!key || used.has(key)) return null;
    used.add(key);
    return key;
  });
}

/** صف إجمالي أو عنوان في آخر الجدول — مش عميل ولا صنف. */
const TOTALS_RE = /^(إجمالي|اجمالي|الإجمالي|الاجمالي|المجموع|مجموع|الجمله|النهائي|total|totals|sum|grand total)$/;

export function looksLikeTotals(name: string): boolean {
  return TOTALS_RE.test(normHeader(name));
}

/** خلية كنص نضيف: من غير مسافات زيادة ولا حروف مخفية. */
export function cellText(v: unknown): string {
  return String(v ?? "")
    .replace(/[\u200b-\u200f\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
