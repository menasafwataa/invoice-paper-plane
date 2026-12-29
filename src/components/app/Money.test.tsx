import { renderToStaticMarkup } from "react-dom/server";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Money, ProfitMoney, moneyTone, profitTone } from "./Money";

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
    // الحجم في `.money-unit` في styles.css بـ`max(0.55em, 10px)` — الاختبار كان لسه بيتحقق من
    // كلاس Tailwind قديم (text-[0.55em]) وبيقفل أحمر بعد ما الحجم انتقل للـCSS.
    expect(unit.className).toContain("money-unit");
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

const settings = { currency: "ج.م" };

describe("moneyTone", () => {
  it("الصفر رمادي مهما كان لونه الأصلي", () => {
    expect(moneyTone(0, "text-destructive-deep")).toBe("text-muted-foreground");
    expect(moneyTone(0, "text-warning-deep")).toBe("text-muted-foreground");
  });
  it("الرقم الحقيقي بيرجع لونه", () => {
    expect(moneyTone(100, "text-warning-deep")).toBe("text-warning-deep");
    expect(moneyTone(-50, "text-destructive-deep")).toBe("text-destructive-deep");
  });
});

describe("ProfitMoney", () => {
  it("الخسارة بكلمة، مش بإشارة سالب", () => {
    const html = renderToStaticMarkup(<ProfitMoney value={-200} settings={settings} />);
    expect(html).toContain("خسارة");
    expect(html).toContain("200");
    expect(html).not.toContain("-200");
    expect(html).toContain("ج.م");
  });
  it("الربح الموجب زي ما هو", () => {
    const html = renderToStaticMarkup(<ProfitMoney value={50} settings={settings} />);
    expect(html).not.toContain("خسارة");
    expect(html).toContain("50");
  });
});

describe("profitTone", () => {
  it("الربح الموجب مش أحمر — ده ربح مش رصيد عميل", () => {
    expect(profitTone(120)).toBe("text-success");
    expect(profitTone(0)).toBe("text-muted-foreground");
    expect(profitTone(-200)).toBe("text-destructive-deep");
  });
});
