import { useRef } from "react";
import { CalendarDays } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Props = {
  value: string;
  onChange: (value: string) => void;
  mode?: "date" | "month";
  id?: string;
  className?: string;
  wrapperClassName?: string;
  overlayClassName?: string;
  min?: string;
  max?: string;
  "aria-label"?: string;
};

/**
 * A date field that always shows Latin digits.
 *
 * A native date input is painted by the phone in the system language, so on an Arabic phone it
 * shows ٢٠٢٦/١٢/٢٣ — and hiding only its text leaves stale digits behind on some WebViews. So the
 * native input is made fully invisible and used only as the thing that opens the phone's own
 * picker, while the visible box below draws the date ourselves in Latin digits.
 *
 * The tap goes to the visible box, not to the invisible input: an invisible input is a tap target
 * some Android WebViews ignore, which is how «بدوس على التاريخ ومش بيفتح حاجة» happened. The box
 * opens the picker itself (`showPicker`), with focus + click as the fallback for older WebViews.
 */
export function DateField({ value, onChange, mode = "date", id, className, wrapperClassName, overlayClassName, ...rest }: Props) {
  const ref = useRef<HTMLInputElement>(null);

  const openPicker = () => {
    const el = ref.current;
    if (!el || el.disabled) return;
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
    const picker = (el as HTMLInputElement & { showPicker?: () => void }).showPicker;
    if (typeof picker === "function") {
      try {
        picker.call(el);
        return;
      } catch {
        // Older WebView: fall through to a click on the input, which opens its own dialog.
      }
    }
    try {
      el.click();
    } catch {
      // Nothing else to try: the field still accepts a typed value.
    }
  };

  const parts = (value || "").split("-");
  // الشهر بيتكتب بالعربي «ديسمبر 2026»، مش «2026/12» (٢٣ ديسمبر ٢٠٢٦): التقارير كانت بتعرض
  // الشهر بشكل واليوم بشكل تاني في نفس البرنامج. اليوم فضل 23/12/2026 — رقم رقم — والشهر اسمه.
  const shown =
    mode === "month"
      ? parts[0] && parts[1]
        ? new Date(Number(parts[0]), Number(parts[1]) - 1, 1).toLocaleDateString("ar-EG-u-nu-latn", { month: "long", year: "numeric" })
        : ""
      : parts[0] && parts[1] && parts[2]
        ? `${parts[2]}/${parts[1]}/${parts[0]}`
        : "";

  return (
    <div className={cn("relative", wrapperClassName)} dir="ltr">
      <div
        role="button"
        tabIndex={0}
        aria-label={rest["aria-label"]}
        onClick={openPicker}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openPicker();
          }
        }}
        className={cn(
          "flex h-9 w-full cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-1 text-base shadow-sm md:text-sm",
          !shown && "text-muted-foreground",
          "focus-within:ring-1 focus-within:ring-ring",
          className,
          overlayClassName,
        )}
      >
        <span dir={mode === "month" ? "rtl" : "ltr"} className="min-w-0 flex-1 truncate">{shown || (mode === "month" ? "شهر/سنة" : "يوم/شهر/سنة")}</span>
        <CalendarDays className="size-4 shrink-0 opacity-70" />
      </div>
      <Input
        ref={ref}
        id={id}
        type={mode}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        tabIndex={-1}
        // **نص المتصفح الأصلي (mm/dd/yyyy) ما يبانش** (٢٣ ديسمبر ٢٠٢٦): `opacity-0` لوحدها ما كانتش
        // كفاية على كل بناء، فالنص كان بيظهر «YYYY/MM/DD». النص بيتشال من جذوره كمان.
        style={{ WebkitTextFillColor: "transparent", color: "transparent" }}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
        {...rest}
      />
    </div>
  );
}
