import { useRef, useState, type InputHTMLAttributes } from "react";
import { parseNumber, round2 } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The same box as every other field in the app. Without it a number box draws as a bare browser
 * input: no border, no padding, full width, sitting on top of its own label. */
const FIELD_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm";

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
export function NumberField({ value, onValue, emptyWhenZero = true, onBlur, onFocus, onMouseUp, className, ...rest }: Props) {
  const [text, setText] = useState<string | null>(null);
  // Selecting inside the focus event is not enough on its own: the browser puts the caret inside the
  // box after that event, which collapses the selection again. So the selection is set once more on
  // the next frame, and the tap that follows is stopped from moving the caret. Measured in a browser,
  // not assumed: focus alone left the caret at the end of 600 instead of selecting it.
  const keepSelection = useRef(false);
  // A number changed from somewhere else (the line menu, a copy, a promotion) must show here even
  // while the box still holds what he typed: otherwise the row keeps the old price on screen while
  // the totals below it have already moved.
  const lastValue = useRef(value);
  /**
   * **اللي كتبه بإيده ما يتسحلش** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: ٥ من ٩ محاولات كتابة كمية ضاعت،
   * والكمية رجعت لـ١).
   *
   * الحفظ مؤجّل ٢٥٠ مللي، فلما القيمة القديمة (١) توصل للحالة والشاشة لسه بتعرض اللي بيكتبه (١٠)،
   * كان الكود بيمسح النص ويرجّع «١» — فالرقم اللي كتبه بيضيع وهو بيتكتب. الرقم اللي إحنا نفسنا
   * بعتّناه (`lastEmitted`) مش «تغيير من برّه»: النص بيفضل زي ما هو.
   */
  const lastEmitted = useRef<number | null>(null);
  if (lastValue.current !== value) {
    lastValue.current = value;
    // The number moved from somewhere else (a copy, the line menu, a promotion): show it.
    // When it moved because of this box's own typing, parseNumber of what he typed IS that number,
    // so the text stays exactly as he wrote it - including "1,500", which used to be wiped back to
    // "1.5" and saved as one pound fifty.
    const echoOfTyping =
      lastEmitted.current !== null && Math.abs(Number(value) - lastEmitted.current) < 0.004;
    if (!echoOfTyping && text !== null && Math.abs(parseNumber(text) - Number(value)) > 0.004) setText(null);
  }
  // The box shows money and quantities the way the paper does: two decimals. A stored unit price can
  // carry more (164 over 6 kilos is 27.3333), and the raw number ran out of the cell and read as a
  // different figure. The number itself is untouched: only what he sees is rounded.
  const shown = text ?? (emptyWhenZero && !value ? "" : String(round2(Number(value) || 0)));

  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      className={cn(FIELD_CLASS, className)}
      value={shown}
      onChange={(e) => {
        // Arabic-Indic digits, "12,50" and "١٢٫٥" are all accepted; the text stays as typed.
        setText(e.target.value);
        const next = parseNumber(e.target.value);
        lastEmitted.current = next;
        onValue(next);
      }}
      onFocus={(e) => {
        // Tapping a box that already holds a number selects the whole figure, so the first digit he
        // types replaces it instead of being tacked on: 1,250 tapped then 3 becomes 3, not 31,250.
        // A second tap lands inside the box, where the browser places the caret, so part of the
        // number can still be corrected. An empty box selects nothing and the keyboard is ready.
        const el = e.target;
        keepSelection.current = el.value !== "";
        if (keepSelection.current) {
          el.select();
          const again = () => {
            if (document.activeElement === el && el.selectionStart === el.selectionEnd) el.select();
          };
          if (typeof requestAnimationFrame === "function") requestAnimationFrame(again);
          else setTimeout(again, 0);
        }
        onFocus?.(e);
      }}
      onMouseUp={(e) => {
        if (keepSelection.current) {
          keepSelection.current = false;
          e.preventDefault();
        }
        onMouseUp?.(e);
      }}
      onBlur={(e) => {
        setText(null);
        onBlur?.(e);
      }}
    />
  );
}
