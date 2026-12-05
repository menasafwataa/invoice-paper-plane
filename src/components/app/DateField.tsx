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
 * The phone's WebView paints a native date input in the system locale, so on an Arabic phone it
 * shows ٢٠٢٦/١٢/٢٣. The native text is made invisible and our own y/m/d label is drawn over it; the
 * native field still owns the value and opens the phone's picker.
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
      <Input
        id={id}
        type={mode}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn("text-transparent [&::-webkit-datetime-edit]:text-transparent", className)}
        {...rest}
      />
      <span
        aria-hidden="true"
        className={cn("pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm", !shown && "text-muted-foreground", overlayClassName)}
      >
        {shown || (mode === "month" ? "YYYY/MM" : "YYYY/MM/DD")}
      </span>
    </div>
  );
}
