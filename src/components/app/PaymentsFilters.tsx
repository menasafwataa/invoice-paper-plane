import { PERIOD_KINDS, type PeriodKind, type PeriodState } from "@/components/app/PeriodPicker";
import { t } from "@/lib/i18n";

/**
 * صف فلاتر السندات — صف واحد.
 *
 * كان على الشاشة **تلات صفوف** من الشرائح: نوع السند (٣ شرائح)، والفترة (٥ شرائح + كارت)، والترتيب
 * (٤ شرائح + سطر عنوان) — بارتفاعات وأشكال مختلفة، فالشاشة كانت بتتقري كأن كل صف حاجة تانية
 * (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧: «٣ صفوف فلاتر مش متسقة… تبقى صف واحد موحّد»).
 *
 * دلوقتي: صف واحد، تلات اختيارات بنفس الشكل ونفس الارتفاع (نوع السند · الفترة · الترتيب)، وكل واحد
 * بيفتح قايمته. تفاصيل الفترة (الشهر/التواريخ) تحت الصف في كارت لوحدها، لأنها مش فلتر تالت.
 */

export type Side = "all" | "in" | "out";
export type PaySort = "newest" | "oldest" | "amountDesc" | "amountAsc";

/**
 * «الكل» مرة واحدة بس (٢٦ ديسمبر ٢٠٢٦): فلتر النوع وفلتر الفترة كانوا الاتنين مكتوب عليهم «الكل»
 * في نفس الشاشة، فما كانش باين «كل إيه». هنا: كل أنواع السند (قبض وصرف).
 */
export const SIDES: Array<[Side, string]> = [
  ["all", "قبض وصرف"],
  ["in", "قبض من العملاء"],
  ["out", "صرف للموردين"],
];

export const PAY_SORTS: Array<[PaySort, string]> = [
  ["newest", "الأحدث"],
  ["oldest", "الأقدم"],
  ["amountDesc", "المبلغ الأكثر"],
  ["amountAsc", "المبلغ الأقل"],
];

export interface PaymentsFilterValue {
  side: Side;
  period: PeriodState;
  sort: PaySort;
}

/** اختيار واحد في الصف: نفس الارتفاع ونفس الإطار لكل التلاتة. */
function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<[string, string]>;
  onChange: (v: string) => void;
}) {
  return (
    <select
      aria-label={label}
      title={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 w-full truncate rounded-xl border border-input bg-card px-2 text-xs font-bold text-foreground"
    >
      {options.map(([key, text]) => (
        <option key={key} value={key}>
          {t(text)}
        </option>
      ))}
    </select>
  );
}

export function PaymentsFilters({
  value,
  onChange,
}: {
  value: PaymentsFilterValue;
  onChange: (next: PaymentsFilterValue) => void;
}) {
  return (
    <div className="mt-3 grid grid-cols-3 gap-1.5" data-testid="payments-filters">
      <FilterSelect
        label={t("نوع السند")}
        value={value.side}
        options={SIDES}
        onChange={(v) => onChange({ ...value, side: v as Side })}
      />
      <FilterSelect
        label={t("الفترة")}
        value={value.period.kind}
        options={PERIOD_KINDS as Array<[PeriodKind, string]>}
        onChange={(k) => onChange({ ...value, period: { ...value.period, kind: k as PeriodKind } })}
      />
      <FilterSelect
        label={t("الترتيب")}
        value={value.sort}
        options={PAY_SORTS}
        onChange={(v) => onChange({ ...value, sort: v as PaySort })}
      />
    </div>
  );
}
