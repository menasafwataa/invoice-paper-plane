import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Money } from "./Money";

/**
 * One shape for the unit: smaller than the figure, never a second number, never split over two
 * lines, and «ج.م» when the shop has not picked a currency.
 */
describe("<Money />", () => {
  it("sets the figure and a smaller, quieter unit together and unbreakable", () => {
    render(<Money value={5000} settings={{ currency: "ج.م" }} className="text-3xl font-extrabold" />);
    const figure = screen.getByText("5,000");
    const unit = screen.getByText("ج.م");
    const box = figure.parentElement as HTMLElement;
    expect(box.className).toContain("whitespace-nowrap");
    expect(box.className).toContain("text-3xl");
    expect(unit.className).toContain("text-[0.55em]");
    expect(unit.className).toContain("opacity-75");
  });

  it("shows ج.م when the shop has no currency, never undefined", () => {
    render(<Money value={0} settings={null} />);
    expect(screen.getByText("0")).toBeTruthy();
    expect(screen.getByText("ج.م")).toBeTruthy();
    expect(screen.queryByText(/undefined/)).toBeNull();
  });

  it("keeps a trailing word like «لنا» outside the no-break pair", () => {
    render(<Money value={2000} settings={{ currency: "ج.م" }} after="لنا" />);
    expect(screen.getByText("لنا")).toBeTruthy();
  });
});
