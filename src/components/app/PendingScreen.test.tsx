import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * التأخير مش فشل.
 *
 * مينا فتح البرنامج أونلاين على نت بطيء (٤.٧ كيلو/ثانية)، فبعد ٧ ثواني الشاشة كلها بقت
 * «الصفحة دي بطيئة في التحميل» — في كل فتحة. البرنامج عنده كاش، والمفروض يكمّل مش يقفل الشاشة.
 * التِست ده بيحمي القاعدة: تحميل بطيء ١٥ ثانية، والشاشة لسه بتدوّر، والمستخدم يقدر يتنقل.
 */
let pathname = "/reports";
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ invalidate: vi.fn(), navigate: vi.fn() }),
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) =>
    select({ location: { pathname } }),
}));

const { PendingScreen } = await import("./PendingScreen");

describe("شاشة التحميل", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pathname = "/reports";
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("بعد ١٥ ثانية لسه بتدوّر، ومش بتحوّل الشاشة لخطأ", () => {
    // الشاشة بقت هياكل تحميل (`animate-pulse`) مش سبينر بـaria-label — الحارس بقى على الهياكل.
    const { container } = render(<PendingScreen />);
    act(() => {
      vi.advanceTimersByTime(15000);
    });
    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
    expect(screen.queryByText("الصفحة دي بطيئة في التحميل")).toBeNull();
    // سطر هادي + زرار يعيد المحاولة، من غير ما يقفل الصفحة
    expect(screen.getByText("إعادة المحاولة")).toBeTruthy();
  });

  it("التنقل لصفحة تانية بيصفّر العدّ", () => {
    const { rerender, container } = render(<PendingScreen />);
    act(() => {
      vi.advanceTimersByTime(8000);
    });
    expect(screen.getByText("إعادة المحاولة")).toBeTruthy();

    pathname = "/invoices";
    rerender(<PendingScreen />);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByText("إعادة المحاولة")).toBeNull();
    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
  });
});
