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
 * native input is made fully invisible and used only as the tap target that opens the phone's own
 * picker, while the visible box below draws the date ourselves in Latin digits.
 */
export function DateField({ value, onChange, mode = "date", id, className, wrapperClassName, overlayClassName, ...rest }: Props) {
  const parts = (value || "").split("-");
  const shown =
    mode === "month"
      ? parts[0] && parts[1]
        ? `${parts[0]}/${parts[1]}`
        : ""
      : parts[0] && parts[1] && parts[2]
        ? `${parts[2]}/${parts[1]}/${parts[0]}`
        : "";

  return (
    <div className={cn("relative", wrapperClassName)} dir="ltr">
      <div
        aria-hidden="true"
        className={cn(
          "flex h-9 w-full items-center gap-2 rounded-md border border-input bg-background px-3 py-1 text-base shadow-sm md:text-sm",
          !shown && "text-muted-foreground",
          "focus-within:ring-1 focus-within:ring-ring",
          className,
          overlayClassName,
        )}
      >
        <span className="min-w-0 flex-1 truncate">{shown || (mode === "month" ? "YYYY/MM" : "YYYY/MM/DD")}</span>
        <CalendarDays className="size-4 shrink-0 opacity-70" />
      </div>
      <Input
        id={id}
        type={mode}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        {...rest}
      />
    </div>
  );
}
