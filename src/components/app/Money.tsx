import type { ReactNode } from "react";
import { currencyOf, formatMoney } from "@/lib/format";
import { t } from "@/lib/i18n";

/**
 * A money figure and its unit, in one shape everywhere in the program.
 *
 * The unit is a label on the number, not a second number: it is set at 0.55 of the number's size,
 * lighter, and quieter (75% opacity), so «5,000 ج.م» reads as five thousand pounds instead of two
 * things competing for the eye. The pair never breaks across two lines, which is what pushed «ج.م»
 * under the figure in the inventory card.
 */
export function Money({
  value,
  settings,
  className,
  after,
  stack,
}: {
  value: number | string | null | undefined;
  settings?: { currency?: string | null } | null | undefined;
  className?: string;
  /** Words that follow the money («لنا» / «علينا»), kept outside the no-break pair. */
  after?: ReactNode;
  /** الرقم في سطر والعمله تحته — للكروت الضيقة. الافتراضي (بدونها) زي ما هو. */
  stack?: boolean;
}) {
  // الصفر محايد: مفيش فلوس اتحركت، فمفيش رقم عريض أسود بيشد العين.
  const zero = Math.abs(Number(value) || 0) < 0.004;
  /**
   * **الرقم لوحده في سطر، والعمله تحته** (٢٩ ديسمبر ٢٠٢٦، تصميم الرئيسية).
   *
   * في كارت عرضه ١٥٩px على تليفون ٣٦٠، «299,638.74» عند ٢٨px + «ج.م» جنبه بيعدّوا عرض الكارت
   * والرقم بيتقطع. الفصل ده بيدي الرقم عرض الكارت كله، و`.amount-fit` بتحسب مقاسه من عرض الكارت
   * نفسه (container query) فمستحيل يخرج. **الشكل بس**: `formatMoney` ما اتلمستش.
   * من غير `stack` كل الشاشات التانية زي ما هي بالحرف.
   */
  if (stack) {
    return (
      <span className={`block${zero ? " opacity-75" : ""}${className ? ` ${className}` : ""}`}>
        <span dir="ltr" className="amount-fit" style={{ unicodeBidi: "isolate" }}>
          {formatMoney(value)}
        </span>
        <span className="amount-under">
          <span dir="rtl" className="unit">
            {currencyOf(settings)}
          </span>
          {after ? (
            <span dir="rtl" className="side">
              {after}
            </span>
          ) : null}
        </span>
      </span>
    );
  }
  // **الصفر بيتخفّف بالشفافية مش بلون** (٢٣ ديسمبر ٢٠٢٦): كلاس اللون الغامق كان بيغلب أبيض الكارت
  // الأخضر، فـ«0 ج.م» في «صافي المشتريات» طلع تباين ١٫٠٥:١ — رقم مش مقروء. الشفافية بتورّث لون
  // السطر نفسه، فبتشتغل على أي خلفية: أبيض ٧٥٪ على `--primary` (oklch(0.5 0.09 183)) = ٥٫٠٣:١.
  return (
    /**
     * **الوحدة ما تركبهاش على الرقم** (٢٣ ديسمبر ٢٠٢٦).
     *
     * في كشف الحساب كانت «ج.م» بتتطبع حرف فوق حرف فوق الرقم: الرقم والوحدة في سطر عربي، والقارئ
     * بيدي للوحدة عرض حرف واحد فبتنكسر «ج» / «.م». الحل مش `flex-wrap` (ده اللي كسرها) — الحل
     * **عزل الاتجاه**: كل جزء `unicode-bidi:isolate` في اتجاهه (الرقم LTR، الوحدة RTL)، والسطر
     * كله `nowrap` فمفيش كسر ولا ترتيب بيدخل على التاني.
     */
    /**
     * **المسافة بين الرقم والوحدة لازم تبقى عنصر flex** (٢٣ ديسمبر ٢٠٢٦): كان بينهم `{" "}` — وده
     * نص أبيض جوّه `inline-flex`، والـflex بيتجاهل النصوص البيضا، فمفيش مسافة خالص: «ج.م» كانت
     * بتركب على الرقم (المراجع قاسها: الرقم عند 541 والوحدة عند 530). `gap-[0.22em]` بتدي مسافة
     * من حجم الرقم نفسه، فتظبط مع أي مقاس وأي عملة.
     */
    <span
      className={`inline-flex max-w-full items-baseline gap-[0.22em] whitespace-nowrap${zero ? " opacity-75" : ""}${className ? ` ${className}` : ""}`}
    >
      <span dir="ltr" style={{ unicodeBidi: "isolate" }}>{formatMoney(value)}</span>
      <span dir="rtl" style={{ unicodeBidi: "isolate" }} className="shrink-0 whitespace-nowrap text-[0.55em] font-normal opacity-75">{currencyOf(settings)}</span>
      {after ? <span className="ms-1 text-[0.7em] font-normal opacity-75">{after}</span> : null}
    </span>
  );
}

/**
 * لون الرقم حسب قيمته: الصفر رمادي محايد، وغير الصفر بياخد لونه.
 *
 * اللون في البرنامج جاي من كلاس على السطر (أحمر للمرتجع، برتقالي للخصم، أخضر للبيع النقدي).
 * الصفر اللي واخد لون بيلفت العين على لا شيء: «خصم البنود 0 ج.م» بالأحمر تقرا كأن فيه مشكلة.
 * مينا شاف ده في التقارير بعد ما الصفر بقى رمادي في شاشة الفاتورة، فالقاعدة واحدة في الاتنين.
 */
export function moneyTone(value: number | string | null | undefined, tone: string): string {
  return Math.abs(Number(value) || 0) < 0.004 ? "text-muted-foreground" : tone;
}

/** هل الرقم ده خسارة (أقل من صفر بجد)؟ */
export function isLoss(value: number | string | null | undefined): boolean {
  return (Number(value) || 0) < -0.004;
}

/**
 * الربح والخسارة: مفيش إشارة سالب في إجمالي ولا كارت.
 *
 * «−200 ج.م» تحت اسم «الربح» رقم بيتقري غلط: علامة ناقص مش كلمة. الكلمة هي اللي بتقول المعنى،
 * والرقم بيفضل رقم عادي بلون تحذيري. قرار مينا: «خسارة 200 ج.م».
 */
export function ProfitMoney({
  value,
  settings,
  className,
}: {
  value: number | string | null | undefined;
  settings?: { currency?: string | null } | null | undefined;
  className?: string;
}) {
  const loss = isLoss(value);
  const abs = Math.abs(Number(value) || 0);
  return (
    <span className={`inline-flex items-baseline gap-1 whitespace-nowrap${className ? ` ${className}` : ""}`}>
      {loss ? <span className="text-[0.8em] font-bold">{t("خسارة")}</span> : null}
      <Money value={abs} settings={settings} {...(loss ? { className: "text-destructive-deep" } : {})} />
    </span>
  );
}

/**
 * لون الربح: موجب = نجاح، سالب = تحذيري، صفر = رمادي.
 *
 * كان مستعمل `balanceTone()` — وهي معمولة لأرصدة العملاء اللي موجبها معناه «عليه فلوس»،
 * فكانت بتصبغ ربح موجب بالأحمر. الربح مالوش علاقة برصيد العميل: موجب ربح، سالب خسارة.
 */
export function profitTone(value: number | string | null | undefined): string {
  const v = Number(value) || 0;
  if (Math.abs(v) < 0.004) return "text-muted-foreground";
  return v > 0 ? "text-success" : "text-destructive-deep";
}
