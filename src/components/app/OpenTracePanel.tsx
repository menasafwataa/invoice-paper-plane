import { useEffect, useState } from "react";

import { openTraceMarks, type OpenTraceMark } from "@/lib/open-trace";
import { traceInUrlNow } from "@/lib/trace-flag";
import { t } from "@/lib/i18n";

/**
 * **أرقام الفتح على الشاشة، مش في الكونسول** (٢٦ ديسمبر ٢٠٢٦).
 *
 * قياس vc396 على جهاز مينا: الفتح **١٣ ثانية**. ومينا ما بيفتحش كونسول — فالقياس اللي بيسجّله
 * `?trace=open` كان بيتكتب ومحدش بيشوفه. الشاشة دي بتعرض الأرقام اللي اتسجلت بالعربي، وتتصوّر
 * وتتبعت زي ما هي.
 *
 * التكلفة: بتترسم بس لما `?trace=open` يتفتح مرة على الجهاز. من غيره مفيش أي حاجة على الشاشة.
 */
const LABELS: Record<string, string> = {
  "beforeLoad:start": "بداية الفتح",
  "beforeLoad:user": "قراءة المستخدم",
  "beforeLoad:done": "قبل ما الشاشة تظهر",
  "تنضيف المداخل": "تنضيف المداخل",
  "فتح التخزين": "فتح التخزين",
  "تحميل نسخة الجهاز": "تحميل نسخة الجهاز",
  "أول رسم": "أول رسم للشاشة",
  "أرقام الرئيسية": "حساب أرقام الرئيسية",
  "قراءة invoices": "قراءة الفواتير",
  "قراءة invoice_items": "قراءة البنود",
  "قراءة payments": "قراءة السندات",
  "قراءة party_balances": "قراءة أرصدة العملاء",
  "قراءة doc_counts": "قراءة عدّاد المستندات",
};

const label = (step: string): string => {
  if (LABELS[step]) return t(LABELS[step] as string);
  // «قراءة <اسم>» بتتكتب عربي + اسم الجدول زي ما هو (الاسم الفني بيساعد في التشخيص).
  if (step.startsWith("قراءة ")) return `${t("قراءة")} ${step.slice(6)}`;
  return step;
};

export function OpenTracePanel() {
  const [open, setOpen] = useState(false);
  const [marks, setMarks] = useState<OpenTraceMark[]>([]);

  useEffect(() => {
    /**
     * **اللوحة ما تفتحش لوحدها** (٢٩ ديسمبر ٢٠٢٦): كانت بتقرا العلم المحفوظ، فمرة واحدة `?trace=open`
     * كانت كفاية إنها تفتح مع كل شاشة وتغطي المحتوى (المراجع ما قدرش يضيف صنف). بقت على العنوان
     * الحالي بس، وأي فتحة عادية ما بتعرضش حاجة.
     */
    if (!traceInUrlNow("open")) return;
    // بعد أول رسم: الأرقام اللي بتتسجل في الرسم نفسه تكون خلصت.
    const id = setTimeout(() => {
      setMarks(openTraceMarks());
      setOpen(true);
    }, 400);
    return () => clearTimeout(id);
  }, []);

  if (!open || !marks.length) return null;

  const last = marks[marks.length - 1];
  const total = last?.ms ?? 0;

  return (
    <div className="fixed inset-x-0 bottom-0 z-50 max-h-[70vh] overflow-auto border-t-2 border-primary bg-background/98 p-3 text-[11px] shadow-lg">
      <div className="mb-1 flex items-center justify-between">
        <b className="text-xs">{t("قياس الفتح")}</b>
        <button type="button" className="rounded border px-2 py-0.5" onClick={() => setOpen(false)}>
          {t("إغلاق")}
        </button>
      </div>
      <div className="mb-2 rounded bg-primary/10 px-2 py-1 text-center text-sm font-bold">
        {t("الإجمالي")}: {(total / 1000).toFixed(1)} {t("ثانية")}
      </div>
      <table className="w-full">
        <tbody>
          {marks.map((m, i) => (
            <tr key={`${m.step}-${i}`} className="border-b border-border/60">
              <td className="py-0.5 text-right font-semibold">{label(m.step)}</td>
              <td className="py-0.5 text-left tabular-nums">{m.ms} ms</td>
              <td className="max-w-[40%] truncate py-0.5 text-left text-muted-foreground">{m.extra ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
