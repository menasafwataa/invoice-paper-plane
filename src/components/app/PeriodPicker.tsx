import { ChevronLeft } from "lucide-react";
import { windowOf, type RangeWindow } from "@/lib/accounting";
import { addDays, cairoDay } from "@/lib/cairo-time";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/app/DateField";
import { t } from "@/lib/i18n";

export type PeriodKind = "day" | "week" | "month" | "range" | "all";

export interface PeriodState {
  kind: PeriodKind;
  day: string;
  from: string;
  to: string;
  month: string;
}

export const PERIOD_KINDS: Array<[PeriodKind, string]> = [
  ["day", "يوم"],
  ["week", "أسبوع"],
  ["month", "شهر"],
  ["range", "فترة"],
  ["all", "كل الفترات"],
];

/** «٣ ديسمبر ٢٠٢٦» — the day as he reads it, not as the input writes it. */
export const prettyDay = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "long", year: "numeric" });
export const prettyShort = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "long" });
export const prettyMonth = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y!, (m ?? 1) - 1, 1).toLocaleDateString("ar-EG-u-nu-latn", { month: "long", year: "numeric" });
};

/** Moves a YYYY-MM-DD by whole days on the Cairo calendar, the calendar the reports count on. */
export const shiftDay = (day: string, days: number) => addDays(day, days);

export const todayKey = () => cairoDay(new Date());

export function newPeriod(kind: PeriodKind = "month"): PeriodState {
  const today = todayKey();
  return { kind, day: today, from: today, to: today, month: today.slice(0, 7) };
}

/** The two dates the picked period covers, or null for «الكل». */
export const periodWindow = (p: PeriodState): RangeWindow | null => windowOf(p.kind, { day: p.day, from: p.from, to: p.to, month: p.month });

/** الشهور اللي تختار منها: آخر ١٨ شهر، والشهر المختار لو أقدم من كده. */
function monthOptions(selected: string): string[] {
  const [y, m] = selected.split("-").map(Number);
  let yy = y ?? new Date().getFullYear();
  let mm = m ?? 1;
  const out: string[] = [];
  for (let i = 0; i < 18; i++) {
    out.push(`${yy}-${String(mm).padStart(2, "0")}`);
    mm -= 1;
    if (mm === 0) {
      mm = 12;
      yy -= 1;
    }
  }
  if (!out.includes(selected)) out.push(selected);
  return out;
}

export function periodLabel(p: PeriodState): string {
  const win = periodWindow(p);
  if (!win) return t("كل الفترات");
  if (p.kind === "day") return prettyDay(win.from);
  if (p.kind === "month") return prettyMonth(p.month);
  return `${prettyShort(win.from)} – ${prettyShort(win.to)}`;
}

/**
 * One picker for a report period: a day, a week, a month, any two dates, or everything.
 * It shows the period it currently covers, in Arabic, above its own inputs.
 */
export function PeriodPicker({ value, onChange }: { value: PeriodState; onChange: (p: PeriodState) => void }) {
  const set = (patch: Partial<PeriodState>) => onChange({ ...value, ...patch });
  return (
    <>
      <div className="flex gap-1.5">
        {PERIOD_KINDS.map(([k, l]) => (
          <Button key={k} size="chip" variant={value.kind === k ? "chipActive" : "chip"} className="flex-1" onClick={() => set({ kind: k })}>
            {t(l)}
          </Button>
        ))}
      </div>
      <PeriodDetail value={value} onChange={onChange} />
    </>
  );
}

/**
 * تفاصيل الفترة وحدها (الشهر/اليوم/الفترة والتواريخ) من غير صف الاختيارات.
 *
 * الشاشات اللي بتختار نوع الفترة من قايمة واحدة (زي «السندات» بعد ما صفوف الفلاتر اتوحّدت — ٢٧
 * ديسمبر ٢٠٢٦) بتستخدم الجزء ده تحت الصف، فما بيتكررش صف الاختيارات مرتين.
 */
export function PeriodDetail({ value, onChange }: { value: PeriodState; onChange: (p: PeriodState) => void }) {
  const today = todayKey();
  const win = periodWindow(value);
  const set = (patch: Partial<PeriodState>) => onChange({ ...value, ...patch });
  return (
    <>
      <div className="mt-2 rounded-xl border border-border bg-card p-2.5 shadow-card">
        <p className="text-center text-xs text-muted-foreground">{t("الفترة")}</p>
        <p className="mt-0.5 text-center text-sm font-bold text-primary">{periodLabel(value)}</p>
        {value.kind === "day" && (
          <DateField wrapperClassName="mt-2" className="h-11 text-sm" value={value.day} max={today} onChange={(v) => v && set({ day: v })} aria-label={t("اليوم")} />
        )}
        {value.kind === "week" && (
          <div className="mt-2 flex items-center gap-2">
            <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("الأسبوع اللي فات")} onClick={() => set({ day: shiftDay(win?.from ?? value.day, -7) })}>
              <ChevronLeft className="size-4 ltr:rotate-180" />
            </Button>
            <DateField wrapperClassName="min-w-0 flex-1" className="h-11 text-sm" value={value.day} max={today} onChange={(v) => v && set({ day: v })} aria-label={t("أي يوم في الأسبوع")} />
            <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("الأسبوع الجاي")} onClick={() => set({ day: shiftDay(win?.from ?? value.day, 7) })}>
              <ChevronLeft className="size-4 rotate-180 ltr:rotate-0" />
            </Button>
          </div>
        )}
        {value.kind === "month" && (
          /* ٢٣٥ (٢٣ ديسمبر ٢٠٢٦): كان `<input type="month">`، والموبايل بيكتبه بصيغته هو —
             «2026/12» — جنب «23/12/2026» في العهدة والفواتير. القايمة بتكتب الشهر بنفس صيغة
             التقرير: «ديسمبر 2026». */
          <select
            className="mt-2 h-11 w-full rounded-md border border-input bg-background px-2 text-sm"
            value={value.month}
            onChange={(e) => set({ month: e.target.value })}
            aria-label={t("الشهر")}
          >
            {monthOptions(value.month).map((m) => (
              <option key={m} value={m}>{prettyMonth(m)}</option>
            ))}
          </select>
        )}
        {value.kind === "range" && (
          <div className="mt-2 space-y-2">
            <label className="flex items-center gap-2 text-xs">
              <span className="w-10 shrink-0 text-muted-foreground">{t("من")}</span>
              <DateField wrapperClassName="min-w-0 flex-1" className="h-11 text-sm" value={value.from} max={value.to} onChange={(v) => v && set({ from: v })} aria-label={t("من تاريخ")} />
            </label>
            <label className="flex items-center gap-2 text-xs">
              <span className="w-10 shrink-0 text-muted-foreground">{t("إلى")}</span>
              <DateField wrapperClassName="min-w-0 flex-1" className="h-11 text-sm" value={value.to} min={value.from} max={today} onChange={(v) => v && set({ to: v })} aria-label={t("إلى تاريخ")} />
            </label>
          </div>
        )}
      </div>
    </>
  );
}
