import { ChevronLeft } from "lucide-react";
import { dayKey, windowOf, type RangeWindow } from "@/lib/accounting";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

export type PeriodKind = "day" | "week" | "month" | "range" | "all";

export interface PeriodState {
  kind: PeriodKind;
  day: string;
  from: string;
  to: string;
  month: string;
}

const KINDS: Array<[PeriodKind, string]> = [
  ["day", "يوم"],
  ["week", "أسبوع"],
  ["month", "شهر"],
  ["range", "فترة"],
  ["all", "الكل"],
];

/** «٣ ديسمبر ٢٠٢٦» — the day as he reads it, not as the input writes it. */
export const prettyDay = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "long", year: "numeric" });
export const prettyShort = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "long" });
export const prettyMonth = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y!, (m ?? 1) - 1, 1).toLocaleDateString("ar-EG-u-nu-latn", { month: "long", year: "numeric" });
};

/** Moves a YYYY-MM-DD by whole days, staying on the local calendar. */
export const shiftDay = (day: string, days: number) => {
  const d = new Date(`${day}T00:00:00`);
  return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days));
};

export const todayKey = () => dayKey(new Date());

export function newPeriod(kind: PeriodKind = "month"): PeriodState {
  const today = todayKey();
  return { kind, day: today, from: today, to: today, month: today.slice(0, 7) };
}

/** The two dates the picked period covers, or null for «الكل». */
export const periodWindow = (p: PeriodState): RangeWindow | null => windowOf(p.kind, { day: p.day, from: p.from, to: p.to, month: p.month });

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
  const today = todayKey();
  const win = periodWindow(value);
  const set = (patch: Partial<PeriodState>) => onChange({ ...value, ...patch });
  return (
    <>
      <div className="flex gap-1.5">
        {KINDS.map(([k, l]) => (
          <Button key={k} size="chip" variant={value.kind === k ? "chipActive" : "chip"} className="flex-1" onClick={() => set({ kind: k })}>
            {t(l)}
          </Button>
        ))}
      </div>
      <div className="mt-2 rounded-xl border border-border bg-card p-2.5 shadow-card">
        <p className="text-center text-xs text-muted-foreground">{t("الفترة")}</p>
        <p className="mt-0.5 text-center text-sm font-bold text-primary">{periodLabel(value)}</p>
        {value.kind === "day" && (
          <input type="date" className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-sm" value={value.day} max={today} onChange={(e) => e.target.value && set({ day: e.target.value })} aria-label={t("اليوم")} />
        )}
        {value.kind === "week" && (
          <div className="mt-2 flex items-center gap-2">
            <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("الأسبوع اللي فات")} onClick={() => set({ day: shiftDay(win?.from ?? value.day, -7) })}>
              <ChevronLeft className="size-4 ltr:rotate-180" />
            </Button>
            <input type="date" className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm" value={value.day} max={today} onChange={(e) => e.target.value && set({ day: e.target.value })} aria-label={t("أي يوم في الأسبوع")} />
            <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("الأسبوع الجاي")} onClick={() => set({ day: shiftDay(win?.from ?? value.day, 7) })}>
              <ChevronLeft className="size-4 rotate-180 ltr:rotate-0" />
            </Button>
          </div>
        )}
        {value.kind === "month" && (
          <input type="month" className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-sm" value={value.month} max={today.slice(0, 7)} onChange={(e) => e.target.value && set({ month: e.target.value })} aria-label={t("الشهر")} />
        )}
        {value.kind === "range" && (
          <div className="mt-2 space-y-2">
            <label className="flex items-center gap-2 text-xs">
              <span className="w-10 shrink-0 text-muted-foreground">{t("من")}</span>
              <input type="date" className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm" value={value.from} max={value.to} onChange={(e) => e.target.value && set({ from: e.target.value })} aria-label={t("من تاريخ")} />
            </label>
            <label className="flex items-center gap-2 text-xs">
              <span className="w-10 shrink-0 text-muted-foreground">{t("إلى")}</span>
              <input type="date" className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm" value={value.to} min={value.from} max={today} onChange={(e) => e.target.value && set({ to: e.target.value })} aria-label={t("إلى تاريخ")} />
            </label>
          </div>
        )}
      </div>
    </>
  );
}
