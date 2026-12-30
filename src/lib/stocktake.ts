import { formatQty, round2 } from "./format";

/**
 * الجرد بالوحدات.
 *
 * شاشة الجرد كانت بتسأل بالوحدة الأساسية بس، والرقم اللي بيتكتب بيتسجّل زي ما هو. صنف معامله ١٢
 * عدّ منه ٣ كراتين كتب ٣ ⇒ الرصيد بقى ٣ قطع بدل ٣٦، والفرق يظهر عجز حقيقي (مينا، ١٦ ديسمبر ٢٠٢٦).
 *
 * القاعدة هنا: اللي بيتكتب بيتحوّل للوحدة الأساسية قبل أي مقارنة أو حفظ، والفرق بيتعرض قبل
 * الاعتماد، ولو حصلت حركة على الصنف أثناء الجرد بتتقال بالكلام.
 */
export type CountUnit = "base" | "second";

export interface UnitInfo {
  baseUnit: string;
  secondName?: string | null | undefined;
  factor?: number | null | undefined;
}

const factorOf = (f?: number | null) => {
  const n = Number(f);
  return Number.isFinite(n) && n > 0 ? n : 1;
};

/**
 * **الرقم لازم يرجع زي ما دخل بالظبط** (قرار مينا، ٢٩ ديسمبر ٢٠٢٦): كان التحويل بيتقرّب لـ٣ خانات في
 * الاتجاهين، فصنف معامله ١٢ والنظام شايف ١ قطعة كان بيتعرض ٠٫٠٨٣ كرتونة، ويرجع ٠٫٩٩٦ — الرقم
 * بيتغيّر وهو راجع من غير ما حد يلمسه.
 *
 * القاعدة دلوقتي: **الضرب بالظبط** (`typed × factor`) والقسمة بالظبط (`base ÷ factor`)، والتقريب
 * للعرض بس (الشاشة بتحوّل لـ٣ خانات وقت القراية). الدالة دي بتشيل **ضوضاء الفاصلة العائمة** وحدها:
 * ١ ÷ ١٢ × ١٢ = ١٫٠٠٠٠٠٠٠٠٠٠٠٠٠٠٠٢ ⇒ ١.
 */
const cleanFloat = (n: number): number => Math.round(n * 1e9) / 1e9;

/** اللي اتكتب في الخانة → وحدة أساسية، بالضبط. */
export function typedToBase(typed: number, unit: CountUnit, factor?: number | null): number {
  const qty = Number(typed) || 0;
  const base = unit === "second" ? qty * factorOf(factor) : qty;
  return cleanFloat(base);
}

/** وحدة أساسية → الرقم اللي يتعرض في الخانة بنفس الوحدة اللي بيعد بيها، من غير تقريب. */
export function baseToTyped(base: number, unit: CountUnit, factor?: number | null): number {
  const qty = Number(base) || 0;
  if (unit !== "second") return qty;
  // القسمة **ما بتتقرّبش**: ١ ÷ ١٢ لازم ترجع ١ لما تتضرب في ١٢ تاني.
  return qty / factorOf(factor);
}

export interface CountInput extends UnitInfo {
  /** الكمية اللي النظام شايفها دلوقتي (وحدة أساسية). */
  systemQty: number;
  /** سعر شراء الوحدة الأساسية: بيه بيتحوّل فرق الكمية لفلوس. */
  costPrice?: number | null;
  /** الكمية اللي كانت على الشاشة لما بدأ يكتب (وحدة أساسية) — بيها بنعرف إن حصلت حركة. */
  baseQty?: number | undefined;
  typed: number;
  unit: CountUnit;
}

export interface CountResult {
  countedBase: number;
  /** الفرق بين اللي عدّه واللي النظام شايفه دلوقتي. */
  diffBase: number;
  /** الفرق بالفلوس (وحدة أساسية × سعر الشراء)، أو null لما الصنف من غير سعر شراء. */
  diffValue: number | null;
  /** النظام اتحرك أثناء الجرد (بيع أو شراء أو تحويل وقع في النص). */
  movedDuringCount: boolean;
  /** السطر اللي بيتعرض تحت الصنف قبل الاعتماد. */
  text: string;
}

export function countLine(input: CountInput): CountResult {
  const countedBase = typedToBase(input.typed, input.unit, input.factor);
  const systemQty = Math.round((Number(input.systemQty) || 0) * 1000) / 1000;
  const diffBase = Math.round((countedBase - systemQty) * 1000) / 1000;
  // **الفرق بيتقال بالفلوس كمان، مش بالكمية بس** (مينا، ١٩ ديسمبر ٢٠٢٦): الجرد اللي بيطلّع ٦ قطع
  // زيادة مش بيقول إنهم ٦٠ ج.م على الرف. الصنف اللي من غير سعر شراء بيقول إن قيمته مش معروفة،
  // مش بيتحسب بصفر.
  const cost = Number(input.costPrice);
  const diffValue = Number.isFinite(cost) && cost > 0 ? round2(diffBase * cost) : null;
  const startedAt = input.baseQty === undefined ? systemQty : Math.round((Number(input.baseQty) || 0) * 1000) / 1000;
  const movedDuringCount = Math.abs(startedAt - systemQty) > 0.0005;
  const base = input.baseUnit;
  const own =
    input.unit === "second" && (input.secondName ?? "").trim()
      ? `${formatQty(Number(input.typed) || 0)} ${input.secondName} = ${formatQty(countedBase)} ${base}`
      : `${formatQty(countedBase)} ${base}`;
  const diffText = diffBase === 0 ? "مطابق" : `${diffBase > 0 ? "+" : "\u2212"}${formatQty(Math.abs(diffBase))} ${base}`;
  const moveText = movedDuringCount ? " · فيه حركة على الصنف أثناء الجرد" : "";
  return {
    countedBase,
    diffBase,
    diffValue,
    movedDuringCount,
    text: `بالنظام ${formatQty(systemQty)} ${base} · العدّ ${own} · الفرق ${diffText}${moveText}`,
  };
}

export interface SummaryLine {
  name: string;
  result: CountResult;
}

/**
 * قيمة فروق الجرد كلها: مجموع (الفرق × سعر الشراء) للأصناف اللي هتتغير، وعدد الأصناف اللي
 * مالهاش سعر شراء فقيمتها مش محسوبة. الصنف المطابق مش داخل في الاتنين.
 */
export function stocktakeValue(lines: SummaryLine[]): { total: number; priced: number; unpriced: number } {
  let total = 0;
  let priced = 0;
  let unpriced = 0;
  for (const line of lines) {
    if (Math.abs(line.result.diffBase) <= 0.0005) continue;
    if (line.result.diffValue === null) unpriced += 1;
    else {
      total += line.result.diffValue;
      priced += 1;
    }
  }
  return { total: round2(total), priced, unpriced };
}

/**
 * **الأصناف اللي هتبقى صفر بعد الاعتماد** (٣٠ ديسمبر ٢٠٢٦): الصنف اللي كان له رصيد واتعدّ صفر
 * بيظهر في الملخص كسطر «−N» وسط بقية الفروق، والشاشة عمرها ما قالت «N صنف هيبقى صفر بقيمة X».
 * دي أخطر جملة قبل الدوس: الاعتماد بيكتب الفرق، والصنف اللي عدّه صفر بيخرج من المخزن بقيمته.
 */
export function stocktakeZeroes(lines: SummaryLine[]): { count: number; value: number; unpriced: number } {
  let count = 0;
  let value = 0;
  let unpriced = 0;
  for (const line of lines) {
    const { countedBase, diffBase, diffValue } = line.result;
    if (Math.abs(countedBase) > 0.0005) continue;
    if (Math.abs(diffBase) <= 0.0005) continue;
    count += 1;
    if (diffValue === null) unpriced += 1;
    else value += diffValue;
  }
  return { count, value: round2(value), unpriced };
}

/**
 * بعد الاعتماد: الكميات اللي **ما اتسجلتش** بس هي اللي تفضل على الشاشة، عشان يعيد اعتمادها من
 * غير ما يعدّ تاني. الكميات اللي اتسجلت بتتمسح زي ما كانت.
 */
export function keptOnly<T>(values: Record<string, T>, keep: Iterable<string>): Record<string, T> {
  const ids = new Set(keep);
  return Object.fromEntries(Object.entries(values).filter(([id]) => ids.has(id)));
}

/** ملخص قبل الاعتماد: الأصناف اللي هتتغير بس. */
export function stocktakeSummary(lines: SummaryLine[]): string {
  const changed = lines.filter((l) => Math.abs(l.result.diffBase) > 0.0005);
  if (changed.length === 0) return "مفيش فرق في أي صنف — الاعتماد مش هيغيّر حاجة.";
  const moved = changed.filter((l) => l.result.movedDuringCount).length;
  const names = changed.slice(0, 3).map((l) => l.name).join("، ");
  const more = changed.length > 3 ? ` وكمان ${changed.length - 3}` : "";
  return `${changed.length} صنف هيتغير: ${names}${more}${moved ? ` · ${moved} فيهم حصلت عليهم حركة أثناء الجرد` : ""}`;
}

/**
 * **رقم للعرض في السجل، وممنوع `NaN`** (٢١ ديسمبر ٢٠٢٦): سجل الجرد عند مينا كان بيطبع `NaN` بعد أي
 * فشل قراءة (`Number(undefined)`)، واللي بيقرا السجل بيفتكر إن الرقم اتغيّر. الرقم الغلط ما يتطبعش:
 * لو مش رقم حقيقي بنقول «—».
 */
export function qtyText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : "—";
}

/**
 * **الرقم اللي الجرد بيتقاس عليه: اللي على الشاشة، مش المخزّن** (٢٩ ديسمبر ٢٠٢٦).
 *
 * الشاشة بتعرض `products.qty` + حركة المستندات اللي بعد الجرد. المندوب بيعدّ **قبال الرقم اللي
 * شايفه**. لكن سطر حركة الجرد كان بيتكتب بـ`qty_before` = الرقم **المخزّن**، والاتنين مختلفين في
 * ٢٥ صنف عند مينا (مثال: مخزّن ٢٩ · شاشة ٨١).
 *
 * النتيجة في شاشة حركة الصنف: الافتتاحي بيتحسب `الحالي − (حركات السجل + حركات المستندات)`، فالسطر
 * اللي بيقول ٢٩ → ٧٤ مع مستندات بتفسّر ٥٢، بيدّي افتتاحي **‎-٢٣** بدل ٢٩ — والسلسلة تتكسر والورقة
 * تقول «رصيد افتتاحي مخترع». لما `before` يبقى رقم الشاشة، الافتتاحي بيرجع ٢٩ بالظبط.
 *
 * الأولوية: مسودة الجرد المستعادة (لو المستخدم شاف رقم ووافق عليه)، وبعدها رقم الشاشة، وبعدها المخزّن.
 */
/**
 * **الأساس اللي بيتبعت للسيرفر: الرصيد المخزّن، مش رقم الشاشة** (٣٠ ديسمبر ٢٠٢٦).
 *
 * السيرفر بيطبّق الجرد كفرق: `v_target = p_qty + (v_now − p_base)`، و`v_now` هو رصيده هو. فلو
 * `p_base` كان رقم الشاشة — وفيه جردة لسه على الجهاز مخلياه ٧ والرصيد المخزّن ١ — السيرفر يكتب
 * `1 + (1 − 7) = −5`: مخزون سالب من عدّة صح.
 *
 * رقم الشاشة مكانه سطر الحركة (`qty_before`) — اللي بيشرح للمستخدم هو اللي شافه. الأساس اللي
 * بيكتب رصيد السيرفر هو المخزّن، دايمًا.
 */
export function countServerBase(stored: number | null | undefined, screen: number | null | undefined): number {
  const s = Number(stored);
  if (stored !== null && stored !== undefined && Number.isFinite(s)) return s;
  return Number(screen) || 0;
}

export function countBase(input: { drafted?: number | null | undefined; shown?: number | null | undefined; stored: number }): number {
  const pick = (v: number | null | undefined) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);
  const drafted = pick(input.drafted);
  if (drafted !== null) return drafted;
  const shown = pick(input.shown);
  if (shown !== null) return shown;
  return pick(input.stored) ?? 0;
}
