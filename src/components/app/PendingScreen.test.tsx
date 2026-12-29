import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **صفر شاشات انتظار** (٢٩ ديسمبر ٢٠٢٦، مينا).
 *
 * الراوتر بيرسم `PendingScreen` في كل صفحة طول ما اللودر شغال. كانت هياكل تحميل + سطر «لسه بنجهّز
 * الشاشة…» + «إعادة المحاولة» + «افتح الرئيسية»، ومينا شافها واقفة عليها بعد ما رجع للبرنامج (سكرين
 * شوت ٢:٤٦ ص). التِست ده بيقفل الباب: الشاشة ما بترسمش ولا حاجة، ولا بعد ١٥ ثانية، حتى لو اللودر
 * علّق — والواحد بيخرج من الشريط السفلي مش من زرار على شاشة انتظار.
 */
// `navigate` لازم ترجّع وعد: الكود بيعمل `.catch` على نتيجتها (`void router.navigate(...).catch(...)`).
const navigate = vi.fn(() => Promise.resolve());
const invalidate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ invalidate, navigate }),
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) =>
    select({ location: { pathname: "/reports" } }),
}));
const copies: string[] = [];
vi.mock("@/lib/offline-cache", () => ({ servedCopiesSnapshot: () => copies }));

const { PendingScreen } = await import("./PendingScreen");

describe("شاشة الانتظار", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    copies.length = 0;
    navigate.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ما بترسمش ولا حاجة — لا هيكل ولا سبينر ولا سطر ولا زرار", () => {
    const { container } = render(<PendingScreen />);
    expect(container.innerHTML).toBe("");
    expect(container.querySelectorAll(".animate-pulse").length).toBe(0);
  });

  it("وبعد ١٥ ثانية لسه ما بترسمش ولا حاجة — اللودر المعلّق ما بيحوّلش الشاشة لانتظار", () => {
    const { container } = render(<PendingScreen />);
    act(() => {
      vi.advanceTimersByTime(15000);
    });
    expect(container.innerHTML).toBe("");
  });

  it("جهاز فيه نسخة محفوظة: مفيش تحويل للرئيسية", () => {
    copies.push("invoices");
    render(<PendingScreen />);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("جهاز مفيهوش ولا نسخة (أول تثبيت): التحويل للرئيسية مرة واحدة", () => {
    render(<PendingScreen />);
    act(() => {
      vi.advanceTimersByTime(3100);
    });
    expect(navigate).toHaveBeenCalledTimes(1);
  });
});
