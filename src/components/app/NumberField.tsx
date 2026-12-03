import { useState, type InputHTMLAttributes } from "react";
import { parseNumber } from "@/lib/format";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: number;
  onValue: (n: number) => void;
  /** Shown when the value is zero and nothing has been typed. */
  emptyWhenZero?: boolean;
};

/**
 * A number box that keeps what he is typing.
 *
 * A plain controlled input that parses on every keystroke eats the decimal point: "12." parses to
 * 12, the box is redrawn as "12", and the next digit makes 125. In a market where half pounds and
 * piastres are normal, that turns 12.50 into 125 and the invoice prints ten times the price.
 *
 * So the typed text lives here, untouched, until he leaves the field; the number goes up on every
 * keystroke so the totals keep up, and on blur the box shows the number again.
 */
export function NumberField({ value, onValue, emptyWhenZero = true, onBlur, ...rest }: Props) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (emptyWhenZero && !value ? "" : String(value));

  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      value={shown}
      onChange={(e) => {
        // Arabic-Indic digits, "12,50" and "١٢٫٥" are all accepted; the text stays as typed.
        setText(e.target.value);
        onValue(parseNumber(e.target.value));
      }}
      onBlur={(e) => {
        setText(null);
        onBlur?.(e);
      }}
    />
  );
}
