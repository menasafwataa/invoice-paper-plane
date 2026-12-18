import { useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { round2 } from "@/lib/format";
import { t } from "@/lib/i18n";

/**
 * A calculator that belongs to the invoice, not to the phone: the rep is standing in front of a
 * customer with a price in his head, and switching apps costs him the sale. It adds, subtracts,
 * multiplies and divides, and the number on the display is the number he says out loud, so it is
 * rounded to two decimals the way money is.
 *
 * The board is the one he asked for: twenty round keys, all the same size, in a 4 x 4 grid with the
 * familiar rows — AC % ⌫ ÷ on top, then 7 8 9, 4 5 6, 1 2 3, and 00 0 . = at the foot. Digits run
 * left to right even though the app is right to left, because that is how a calculator is read.
 */
export function Calculator({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [display, setDisplay] = useState("0");
  const [acc, setAcc] = useState<number | null>(null);
  const [op, setOp] = useState<string | null>(null);
  const [fresh, setFresh] = useState(true);
  // What he has typed so far, above the number: «5 × 6» while he types, «5 × 6 =» after equals.
  // The big figure stays the number he is entering, so the expression never hides it.
  const [expr, setExpr] = useState("");

  const apply = (a: number, b: number, o: string): number => {
    if (o === "+") return a + b;
    if (o === "−") return a - b;
    if (o === "×") return a * b;
    if (o === "÷") return b === 0 ? 0 : a / b;
    return b;
  };

  const digit = (d: string) => {
    // A digit after a finished sum starts a new one.
    if (expr.endsWith("=")) setExpr("");
    setDisplay((cur) => {
      if (fresh) return d === "." ? "0." : d === "00" ? "0" : d;
      if (d === "." && cur.includes(".")) return cur;
      if (d === "00") return cur === "0" ? "0" : `${cur}00`;
      return cur === "0" && d !== "." ? d : cur + d;
    });
    setFresh(false);
  };

  const operator = (o: string) => {
    const value = Number(display) || 0;
    const next = acc === null || op === null ? value : apply(acc, value, op);
    setAcc(next);
    setOp(o);
    setDisplay(String(round2(next)));
    setFresh(true);
    setExpr(`${round2(next)} ${o}`);
  };

  const percent = () => {
    const next = round2((Number(display) || 0) / 100);
    setDisplay(String(next));
    setFresh(false);
  };

  const equals = () => {
    if (acc === null || op === null) return;
    const next = round2(apply(acc, Number(display) || 0, op));
    setExpr(`${expr ? `${expr.trim()} ` : ""}${display} =`);
    setDisplay(String(next));
    setAcc(null);
    setOp(null);
    setFresh(true);
  };

  const clear = () => {
    setExpr("");
    setDisplay("0");
    setAcc(null);
    setOp(null);
    setFresh(true);
  };

  const back = () => {
    setDisplay((cur) => (cur.length > 1 ? cur.slice(0, -1) : "0"));
    setFresh(false);
  };

  // Every key is a circle of the same diameter: the grid sets the width, aspect-square makes the
  // circle, and the three colours are the reference's three — grey for what changes the operation,
  // white for the digits, orange for the key that finishes the sum.
  const key = "grid aspect-square w-full place-items-center rounded-full text-[22px] font-semibold tabular-nums transition-colors active:brightness-95";
  const grey = `${key} bg-[#dfe3e7] text-foreground`;
  const white = `${key} bg-white text-foreground shadow-sm`;
  const orange = `${key} bg-[#ff8a00] text-white`;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-[21rem] gap-3 rounded-2xl border-none bg-[#eef1f3] p-4">
        <DialogTitle className="text-start text-base font-bold text-muted-foreground">{t("آلة حاسبة")}</DialogTitle>
        {/* A large display, as on the phone's own calculator: the number sits at its foot, right
            aligned, and there is room above it for a long figure. */}
        <div dir="ltr" className="flex min-h-[6rem] flex-col items-end justify-end gap-1 overflow-hidden px-2 pb-1">
          <p className="w-full truncate text-end text-lg font-semibold text-muted-foreground tabular-nums">
            {expr.endsWith("=") ? expr : op !== null ? `${expr}${fresh ? "" : ` ${display}`}` : expr || "\u00a0"}
          </p>
          <p className="w-full truncate text-end text-[38px] font-semibold leading-tight tabular-nums">{display}</p>
        </div>
        {/* dir=ltr so the digits read 7-8-9 / 4-5-6 / 1-2-3 from the left, the way a calculator is
            read, even though the rest of the app is right to left. */}
        <div dir="ltr" className="grid grid-cols-4 gap-2.5">
          <button type="button" className={grey} onClick={clear} aria-label={t("مسح الكل")}>AC</button>
          <button type="button" className={grey} onClick={percent} aria-label={t("بالمية")}>%</button>
          <button type="button" className={grey} onClick={back} aria-label={t("امسح رقم")}>⌫</button>
          <button type="button" className={grey} onClick={() => operator("÷")} aria-label={t("قسمة")}>÷</button>

          {["7", "8", "9"].map((d) => (
            <button key={d} type="button" className={white} onClick={() => digit(d)}>{d}</button>
          ))}
          <button type="button" className={grey} onClick={() => operator("×")} aria-label={t("ضرب")}>×</button>

          {["4", "5", "6"].map((d) => (
            <button key={d} type="button" className={white} onClick={() => digit(d)}>{d}</button>
          ))}
          <button type="button" className={grey} onClick={() => operator("−")} aria-label={t("طرح")}>−</button>

          {["1", "2", "3"].map((d) => (
            <button key={d} type="button" className={white} onClick={() => digit(d)}>{d}</button>
          ))}
          <button type="button" className={grey} onClick={() => operator("+")} aria-label={t("جمع")}>+</button>

          <button type="button" className={white} onClick={() => digit("00")}>00</button>
          <button type="button" className={white} onClick={() => digit("0")}>0</button>
          <button type="button" className={white} onClick={() => digit(".")}>.</button>
          <button type="button" className={orange} onClick={equals} aria-label={t("يساوي")}>=</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
