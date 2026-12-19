import { round2 } from "@/lib/format";

/**
 * الضريبة على الفاتورة: نسبة + مبلغ، بيتخزّنوا كسطر في `extra_charges` بتاع الفاتورة.
 *
 * ليه كده: `extra_charges` موجودة على السيرفر (jsonb جوه الفاتورة) وبتطبع في A4 و80 مم وبتشتغل
 * أوفلاين، فمفيش migration ومفيش عمود جديد. لو حطينا `tax_rate` حقل على الفاتورة، أول حفظ بيرجّع
 * صف السيرفر ويستبدل النسخة المحلية، فالحقل يتمسح (invoice-cache.ts بياخد `{ ...saved }`).
 *
 * النسبة الافتراضية بتتخزن **على الجهاز** (`localStorage`) وتتفتكر للفاتورة الجاية. مش على السيرفر:
 * الإعدادات أعمدة عادية، وأي حقل جديد هناك محتاج migration.
 */

const RATE_KEY = "tax-rate";
const NUMBER_KEY = "tax-number";

/** اسم سطر الضريبة في الفاتورة والطباعة. */
export function taxLineName(rate: number): string {
  // **النسبة في الاسم لازم تكون اللي اتحسب بيها المبلغ**: كانت بتتقرّب لقرشين والضريبة بتتحسب
  // بالنسبة كاملة، فأساس ١٠٬٠٠٠ ونسبة ١٤٫٣٧٥٪ كان بيتحفظ ١٬٤٣٧٫٥٠ وأول فتح للتعديل يحسب ١٬٤٣٨٫٠٠
  // — الفاتورة تتغيّر لوحدها (١٨ ديسمبر ٢٠٢٦). بنشيل الأصفار الزيادة بس.
  const clean = Number(Math.abs(Number(rate) || 0).toFixed(4));
  return `ضريبة ${clean}%`;
}

/** مبلغ الضريبة على أساس المبلغ قبل الضريبة. صفر نسبة = مفيش سطر خالص. */
export function taxAmount(base: number, rate: number): number {
  const r = Math.abs(Number(rate) || 0);
  if (r <= 0) return 0;
  return round2(Math.abs(Number(base) || 0) * (r / 100));
}

/** السطر اللي بيتضاف في `extra_charges`، أو null لو النسبة صفر. */
export function taxCharge(base: number, rate: number): { name: string; amount: number } | null {
  const amount = taxAmount(base, rate);
  if (amount <= 0) return null;
  return { name: taxLineName(rate), amount };
}

/**
 * نسبة ضريبة سطر موجود، من اسمه. المرتجع بيرجع بنفس النسبة الأصلية لأن الاسم بيتنقل مع الفاتورة.
 * `null` لما السطر مش ضريبة.
 */
export function rateOfTaxLine(name: string): number | null {
  const text = String(name ?? "").trim();
  // **أي سطر فيه «ضريبة»** — مش بس الاسم اللي إحنا بنكتبه: «ضريبة القيمة المضافة» أو «VAT 14%»
  // كانوا بيتعاملوا كسطر مصاريف عادي، فالتعديل/النسخ بيضيف «ضريبة 14%» جنبه: ١,٠٠٠ + ١٤٠ + ١٤٠ =
  // ١,٢٨٠ بدل ١,١٤٠ (١٨ ديسمبر ٢٠٢٦).
  const m = /([\d.]+)\s*%/.exec(text);
  if (m) {
    const r = Number(m[1]);
    if (Number.isFinite(r)) return r;
  }
  // «ضريبة القيمة المضافة» بلا نسبة: مفيش نسبة تتقرا، فمش بنخترع واحدة.
  return null;
}

/** هل السطر ده سطر ضريبة؟ */
export function isTaxLine(name: string): boolean {
  // **أي سطر ضريبة، حتى اللي بنسبته مش مكتوبة**: «ضريبة القيمة المضافة» كان بيتعامل كسطر مصاريف
  // عادي، فالتعديل/النسخ يضيف «ضريبة 14%» جنبه: ١,٠٠٠ + ١٤٠ + ١٤٠ = ١,٢٨٠ بدل ١,١٤٠ (١٨ ديسمبر ٢٠٢٦).
  if (rateOfTaxLine(name) !== null) return true;
  return /ضريبة|vat|tax/i.test(String(name ?? ""));
}

/** النسبة الافتراضية المحفوظة على الجهاز (صفر لو مفيش). */
export function savedTaxRate(): number {
  try {
    const raw = localStorage.getItem(RATE_KEY);
    const r = Number(raw);
    return Number.isFinite(r) && r > 0 ? r : 0;
  } catch {
    return 0;
  }
}

/** بتتفتكر للفاتورة الجاية. صفر بيمسحها. */
export function rememberTaxRate(rate: number): void {
  try {
    const r = Math.abs(Number(rate) || 0);
    if (r > 0) localStorage.setItem(RATE_KEY, String(r));
    else localStorage.removeItem(RATE_KEY);
  } catch {
    /* مساحة مش متاحة: النسبة تفضل للجلسة دي بس */
  }
}

/** الرقم الضريبي للشركة — على الجهاز بس (قرار مينا، ١٧ ديسمبر ٢٠٢٦). */
export function savedTaxNumber(): string {
  try {
    return localStorage.getItem(NUMBER_KEY) ?? "";
  } catch {
    return "";
  }
}

export function rememberTaxNumber(value: string): void {
  try {
    const v = String(value ?? "").trim();
    if (v) localStorage.setItem(NUMBER_KEY, v);
    else localStorage.removeItem(NUMBER_KEY);
  } catch {
    /* نفس الحكاية */
  }
}

/**
 * **نصيب المرتجع من ضريبة الفاتورة الأصلية** (١٩ ديسمبر ٢٠٢٦).
 *
 * المرتجع الكامل على فاتورة بنودها ٣٠٠ وخصمها ٣٠ وضريبتها ٣٧٫٨ (صافي ٣٠٧٫٨) كان بيتعمل بإجمالي
 * ٢٧٠ — الضريبة مش موجودة — فرصيد العميل يطلع ١٧٠ له بدل ٢٠٧٫٨: عميل رجّع كل حاجة ودفع ٣٠٧٫٨،
 * والبرنامج بيرجّعه ٢٧٠ بس (ولو المندوب ردّ كاش من الخزنة، بيردّ ٢٧٠).
 *
 * الضريبة اتشالت من الفواتير الجديدة، فالحالة دي بتخص المستندات القديمة — ومستند قديم أرقامه ما
 * بتتغيّرش. القاعدة: المرتجع بياخد نصيبه من سطر الضريبة بنسبة قيمته، زي نصيبه من الخصم بالحرف.
 */
export function returnTaxShare(input: {
  /** سطور المصاريف/الضريبة على الفاتورة الأصلية. */
  lines: Array<{ name?: string | null; amount?: unknown }> | null | undefined;
  /** إجمالي بنود المرتجع. */
  subtotal: number;
  /** إجمالي بنود الفاتورة الأصلية. */
  origSubtotal: number;
  /**
   * الضريبة اللي **اتخصمت خلاص** في مرتجعات سابقة على نفس المستند. من غيرها كل مرتجع بياخد
   * «نصيبه المقرّب» لوحده، ومجموع المرتجعات بيزيد عن الضريبة اللي اتدفعت:
   * أصل ضريبته ٠٫٠٢ و٣ بنود × ٠٫٠٥ — ثلاثة مرتجعات كل واحد ٠٫٠١ = ٠٫٠٣، فيتسجل للعميل ٠٫١٨ بدل
   * ٠٫١٧ وهو رجّع الكمية كلها (١٩ ديسمبر ٢٠٢٦).
   */
  alreadyReturnedTax?: number;
  /**
   * إجمالي بنود المرتجعات السابقة على نفس المستند. مع `alreadyReturnedTax` بتخلي الحساب **تراكمي**:
   * كل مرتجع بياخد `تقريب(الضريبة × المرتجع التراكمي ÷ الأصل) − اللي اتخصم خلاص`. من غيرها آخر
   * مرتجع بياخد نصيبه المقرّب هو كمان، فالمجموع بيفضل ناقص قرش:
   * أصل ٣ × ١٠٠ وضريبته ٣٧٫٨١ — تلات مرتجعات وحدة-وحدة = ١٢٫٦٠ × ٣ = ٣٧٫٨٠، والرصيد يفضل ٠٫٠١
   * مش صفر (١٩ ديسمبر ٢٠٢٦). بالقاعدة دي: ١٢٫٦٠ · ١٢٫٦١ · ١٢٫٦٠ = ٣٧٫٨١ بالقرش.
   */
  alreadyReturnedSubtotal?: number;
}): { name: string; amount: number } | null {
  const line = (input.lines ?? []).find((l) => isTaxLine(String(l?.name ?? "")));
  const amount = round2(Math.abs(Number(line?.amount) || 0));
  if (!line || amount <= 0) return null;
  const orig = Number(input.origSubtotal) || 0;
  const sub = Math.abs(Number(input.subtotal) || 0);
  // **الباقي من الضريبة، مش سقف المستند في كل مرة**: آخر مرتجع بياخد اللي فضل بالظبط.
  const remaining = round2(Math.max(amount - Math.abs(Number(input.alreadyReturnedTax) || 0), 0));
  if (remaining <= 0) return null;
  // **تراكمي مش لكل مرتجع لوحده** (١٩ ديسمبر ٢٠٢٦): نصيب المرتجع = تقريب(الضريبة × النسبة
  // التراكمية) ناقص اللي اتخصم خلاص. لما الكمية ترجع كلها، النسبة التراكمية = ١، فآخر مرتجع بياخد
  // الفرق المتبقي بالقرش — ومجموع المرتجعات بيساوي ضريبة الأصل بالظبط، والرصيد بيقفل على صفر.
  const alreadySub = Math.abs(Number(input.alreadyReturnedSubtotal) || 0);
  const cumSub = orig > 0 ? Math.min(alreadySub + sub, orig) : alreadySub + sub;
  const cumShare = orig > 0 ? round2((amount * cumSub) / orig) : amount;
  const share = round2(cumShare - Math.abs(Number(input.alreadyReturnedTax) || 0));
  const capped = Math.min(Math.max(share, 0), remaining);
  if (capped <= 0) return null;
  return { name: String(line.name ?? "ضريبة"), amount: capped };
}
