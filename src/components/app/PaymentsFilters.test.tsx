import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { newPeriod } from "./PeriodPicker";
import { PaymentsFilters, type PaymentsFilterValue } from "./PaymentsFilters";

/**
 * **٣ صفوف فلاتر مش متسقة في السندات** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧: «الصفوف التلاتة بتظهر
 * بارتفاعات/تسميات مختلفة، مش صف واحد موحّد»).
 *
 * التست بيثبّت الشكل والسلوك: صف واحد فيه تلات اختيارات، وكل واحد بيعدّل الجزء بتاعه بس (ما بيلمسش
 * الباقي) — يعني تحويل الصفوف لصف واحد ما ضيّعش ولا فلتر.
 */
const value: PaymentsFilterValue = { side: "all", period: newPeriod("month"), sort: "newest" };

describe("صف فلاتر السندات", () => {
  it("صف واحد، تلات اختيارات", () => {
    render(<PaymentsFilters value={value} onChange={() => {}} />);
    const row = screen.getByTestId("payments-filters");
    expect(row.querySelectorAll("select")).toHaveLength(3);
    expect(screen.getByLabelText("نوع السند")).toBeTruthy();
    expect(screen.getByLabelText("الفترة")).toBeTruthy();
    expect(screen.getByLabelText("الترتيب")).toBeTruthy();
  });

  it("نوع السند بيغيّر النوع بس", () => {
    const onChange = vi.fn();
    render(<PaymentsFilters value={value} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("نوع السند"), { target: { value: "out" } });
    expect(onChange).toHaveBeenCalledWith({ ...value, side: "out" });
  });

  it("الفترة بتغيّر نوع الفترة وبس، والتواريخ بتفضل زي ما هي", () => {
    const onChange = vi.fn();
    const period = { ...newPeriod("month"), month: "2026-11" };
    render(<PaymentsFilters value={{ ...value, period }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("الفترة"), { target: { value: "week" } });
    expect(onChange).toHaveBeenCalledWith({ ...value, period: { ...period, kind: "week" } });
  });

  it("الترتيب بيغيّر الترتيب بس", () => {
    const onChange = vi.fn();
    render(<PaymentsFilters value={value} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("الترتيب"), { target: { value: "amountDesc" } });
    expect(onChange).toHaveBeenCalledWith({ ...value, sort: "amountDesc" });
  });

  it("كل الاختيارات المتاحة معروضة، والقيمة الحالية هي المختارة", () => {
    render(
      <PaymentsFilters value={{ ...value, side: "in", sort: "oldest" }} onChange={() => {}} />,
    );
    const side = screen.getByLabelText("نوع السند") as HTMLSelectElement;
    const sort = screen.getByLabelText("الترتيب") as HTMLSelectElement;
    const period = screen.getByLabelText("الفترة") as HTMLSelectElement;
    expect(side.value).toBe("in");
    expect(sort.value).toBe("oldest");
    expect([...side.options].map((o) => o.value)).toEqual(["all", "in", "out"]);
    expect([...sort.options].map((o) => o.value)).toEqual([
      "newest",
      "oldest",
      "amountDesc",
      "amountAsc",
    ]);
    expect([...period.options].map((o) => o.value)).toEqual([
      "day",
      "week",
      "month",
      "range",
      "all",
    ]);
  });
});
