// @vitest-environment jsdom
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NumberField } from "./NumberField";
import { baseToTyped, typedToBase, type CountUnit } from "@/lib/stocktake";

function Harness({ systemQty, factor, unit = "base" }: { systemQty: number; factor: number; unit?: CountUnit }) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [bases, setBases] = useState<Record<string, number>>({});
  const onCount = (_id: string, qty: number, typed: number) => {
    setBases((b) => (b["p1"] === undefined ? { ...b, p1: qty } : b));
    setCounts((c) => ({ ...c, p1: typedToBase(typed, unit, factor) }));
  };
  const count = counts["p1"];
  return (
    <>
      <NumberField
        value={baseToTyped(count ?? 0, unit, factor)}
        emptyWhenZero={count === undefined}
        onValue={(v) => onCount("p1", systemQty, v)}
      />
      <span data-testid="counts">{count === undefined ? "none" : String(count)}</span>
      <span data-testid="base">{bases["p1"] === undefined ? "none" : String(bases["p1"])}</span>
      <span data-testid="diff">{count === undefined ? "none" : String(count - systemQty)}</span>
    </>
  );
}

describe("خانة العدّ في الجرد: الرقم اللي بيتكتب لازم يوصل للحفظ كتغيير", () => {
  it("يكتب ٥ ثم يخرج من الخانة: الرقم بيفضل ٥ والفرق مش صفر", () => {
    render(<Harness systemQty={0} factor={1} />);
    const box = screen.getByRole("textbox");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "5" } });
    fireEvent.blur(box);
    expect((box as HTMLInputElement).value).toBe("5");
    expect(screen.getByTestId("counts").textContent).toBe("5");
    expect(screen.getByTestId("diff").textContent).toBe("5");
  });

  it("يعدّل رقم موجود: ١٢ ← ٩ والخانة تفضل ٩", () => {
    render(<Harness systemQty={12} factor={1} />);
    const box = screen.getByRole("textbox");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "9" } });
    fireEvent.blur(box);
    expect((box as HTMLInputElement).value).toBe("9");
    expect(screen.getByTestId("diff").textContent).toBe("-3");
  });

  it("صنف بمعامل: يكتب ٢ كراتين (معامل ٣٠) = ٦٠ قطعة", () => {
    render(<Harness systemQty={30} factor={30} unit="second" />);
    const box = screen.getByRole("textbox");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "2" } });
    fireEvent.blur(box);
    expect(screen.getByTestId("counts").textContent).toBe("60");
    expect(screen.getByTestId("diff").textContent).toBe("30");
  });
});
