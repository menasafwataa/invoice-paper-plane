import { useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { round2 } from "@/lib/format";
import { t } from "@/lib/i18n";

/**
 * A calculator that belongs to the invoice, not to the phone: the rep is standing in front of a
 * customer with a price in his head, and switching apps costs him the sale. It adds, subtracts,
 * multiplies and divides, and the number on the display is the number he says out loud, so it is
 * rounded to two decimals the way money is.
 */
export function Calculator({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [display, setDisplay] = useState("0");
  const [acc, setAcc] = useState<number | null>(null);
  const [op, setOp] = useState<string | null>(null);
  const [fresh, setFresh] = useState(true);

  const apply = (a: number, b: number, o: string): number => {
    if (o === "+") return a + b;
    if (o === "−") return a - b;
    if (o === "×") return a * b;
    if (o === "÷") return b === 0 ? 0 : a / b;
    return b;
  };

  const digit = (d: string) => {
    setDisplay((cur) => {
      if (fresh) return d === "." ? "0." : d;
      if (d === "." && cur.includes(".")) return cur;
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
  };

  const equals = () => {
    if (acc === null || op === null) return;
    const next = round2(apply(acc, Number(display) || 0, op));
    setDisplay(String(next));
    setAcc(null);
    setOp(null);
    setFresh(true);
  };

  const clear = () => {
    setDisplay("0");
    setAcc(null);
    setOp(null);
    setFresh(true);
  };

  const back = () => {
    setDisplay((cur) => (cur.length > 1 ? cur.slice(0, -1) : "0"));
    setFresh(false);
  };

  const key = "flex h-14 items-center justify-center rounded-xl border border-border bg-card text-xl font-bold active:bg-muted";

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-[20rem] gap-3 rounded-2xl p-4">
        <DialogTitle className="text-start text-base font-bold">{t("آلة حاسبة")}</DialogTitle>
        <div
          dir="ltr"
          className="rounded-xl border-2 border-border bg-muted px-3 py-4 text-end text-3xl font-extrabold tabular-nums"
        >
          {display}
        </div>
        <div className="grid grid-cols-4 gap-2">
          <button type="button" className={key} onClick={clear}>{t("مسح")}</button>
          <button type="button" className={key} onClick={back}>⌫</button>
          <button type="button" className={key} onClick={() => operator("÷")}>÷</button>
          <button type="button" className={key} onClick={() => operator("×")}>×</button>

          {["7", "8", "9"].map((d) => (
            <button key={d} type="button" className={key} onClick={() => digit(d)}>{d}</button>
          ))}
          <button type="button" className={key} onClick={() => operator("−")}>−</button>

          {["4", "5", "6"].map((d) => (
            <button key={d} type="button" className={key} onClick={() => digit(d)}>{d}</button>
          ))}
          <button type="button" className={key} onClick={() => operator("+")}>+</button>

          {["1", "2", "3"].map((d) => (
            <button key={d} type="button" className={key} onClick={() => digit(d)}>{d}</button>
          ))}
          <button type="button" className={`${key} row-span-2 bg-primary text-primary-foreground`} onClick={equals}>=</button>

          <button type="button" className={`${key} col-span-2`} onClick={() => digit("0")}>0</button>
          <button type="button" className={key} onClick={() => digit(".")}>.</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
