// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

/**
 * **حركة الصنف بتتفتح من اسم الصنف بس** (٢١ ديسمبر ٢٠٢٦، مينا: «كل مربع بيدخلني على حركة الصنف»).
 *
 * الحارس ده سلوكي على الـDOM: بيدوّر على الصنف اللي جوه `<a>`، وخانة الكمية وأزرار الوحدة **مش**
 * جوه `<a>`. قبل الإصلاح كان الصف كله `<Link>`، فكل الدوم ده كان جوه لينك.
 */
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: unknown) => opts,
  Link: ({ to, search, children }: { to: string; search?: { id?: string }; children: unknown }) => (
    <a href={`${to}?id=${search?.id ?? ""}`}>{children as never}</a>
  ),
}));

const { StockRow } = await import("@/routes/_authenticated/inventory");

const product = {
  id: "p1",
  name: "صنف تجريبي",
  unit: "قطعة",
  unit2_name: "كرتونة",
  unit2_factor: 12,
  qty: -12,
  sale_price: 20,
  cost_price: 10,
  min_qty: 0,
  code: null,
} as never;

const settings = { currency: "EGP", decimals: 2, store_name: "متجري" } as never;

const renderRow = (stocktake: boolean) =>
  render(
    <StockRow
      p={product}
      settings={settings}
      stocktake={stocktake}
      stockUnknown={false}
      count={stocktake ? 0 : undefined}
      unit="base"
      base={-12}
      onCount={() => undefined}
      onUnit={() => undefined}
          purchaseCost={12}
    />,
  );

describe("صف الجرد: مين بيفتح حركة الصنف", () => {
  it("اسم الصنف جوه لينك بيفتح حركة الصنف", () => {
    const { container } = renderRow(false);
    const name = screen.getByText("صنف تجريبي");
    const link = name.closest("a");
    expect(link).toBeTruthy();
    expect(link!.getAttribute("href")).toContain("/product-movement");
    expect(link!.getAttribute("href")).toContain("p1");
    expect(container).toBeTruthy();
  });

  it("خانة الكمية مش جوه لينك — الكتابة فيها ما بتطلعش من الشاشة", () => {
    const { container } = renderRow(true);
    const input = container.querySelector("input");
    expect(input).toBeTruthy();
    expect(input!.closest("a")).toBeNull();
  });

  it("أزرار الوحدة مش جوه لينك", () => {
    const { container } = renderRow(true);
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) expect(b.closest("a")).toBeNull();
  });
});
