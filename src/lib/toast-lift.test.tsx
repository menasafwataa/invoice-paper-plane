import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { TOAST_MIN_LIFT, TOAST_ROW_CLEARANCE, toastLiftPx, useToastLift } from "./toast-lift";

/**
 * **التوست ما يغطّيش صف الأزرار** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧ — قياسين: «التوست بيقع فوق صف
 * الأزرار ويمنع الضغط عليه وهو ظاهر»). الرقم اللي بيتحسب من ارتفاع الشريط الثابت، مش رقم مكتوب في
 * الكود، عشان الشريط بيكبر (سطر تحذير، زرار زيادة).
 */
describe("إزاحة التوست", () => {
  it("من غير شريط: الإزاحة القديمة بحد أدنى", () => {
    expect(toastLiftPx(0)).toBe(TOAST_MIN_LIFT);
    expect(toastLiftPx(null)).toBe(TOAST_MIN_LIFT);
    expect(toastLiftPx(Number.NaN)).toBe(TOAST_MIN_LIFT);
  });

  it("فوق شريط التنقّل + صف أزرار كامل", () => {
    expect(toastLiftPx(64)).toBe(64 + TOAST_ROW_CLEARANCE);
    expect(toastLiftPx(64)).toBeGreaterThan(TOAST_MIN_LIFT);
  });

  it("شريط الفاتورة العالي (١٣٠) بيرفع التوست فوقه هو كمان", () => {
    expect(toastLiftPx(130)).toBe(130 + TOAST_ROW_CLEARANCE);
    expect(toastLiftPx(130)).toBeGreaterThan(toastLiftPx(64));
  });

  it("ارتفاع سالب أو صفر مش بيقلّل الإزاحة", () => {
    expect(toastLiftPx(-40)).toBe(TOAST_MIN_LIFT);
  });
});

function Bar({ height }: { height: number }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useToastLift(ref);
  return (
    <div
      ref={(el) => {
        ref.current = el;
        // jsdom مابيقيسش حاجة: بنحط الارتفاع اللي الشريط هيرجّعه على الشاشة الحقيقية.
        if (el)
          el.getBoundingClientRect = () =>
            ({
              height,
              width: 390,
              top: 0,
              left: 0,
              right: 390,
              bottom: height,
              x: 0,
              y: 0,
              toJSON: () => ({}),
            }) as DOMRect;
      }}
      data-testid="bar"
    />
  );
}

describe("الشاشة بترفع التوست بنفسها", () => {
  afterEach(() => {
    document.documentElement.removeAttribute("data-toast-lift");
    document.documentElement.style.removeProperty("--toast-lift");
  });

  it("بتحسب الإزاحة من الشريط اللي في الشاشة", () => {
    const { unmount } = render(<Bar height={130} />);
    expect(document.documentElement.getAttribute("data-toast-lift")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--toast-lift")).toBe(
      `${130 + TOAST_ROW_CLEARANCE}px`,
    );
    unmount();
  });

  it("لما الشاشة تتقفل الإزاحة بترجع لأصلها", () => {
    const { unmount } = render(<Bar height={64} />);
    expect(document.documentElement.style.getPropertyValue("--toast-lift")).not.toBe("");
    unmount();
    expect(document.documentElement.hasAttribute("data-toast-lift")).toBe(false);
    expect(document.documentElement.style.getPropertyValue("--toast-lift")).toBe("");
  });
});

/**
 * القاعدة اللي بتمنع التوست من إنه ياكل الدوسة: الطبقة كلها `pointer-events: none`، وأزرار التوست
 * نفسها بس اللي بتشتغل. وده لازم يكون في الـCSS بـ`!important` — ستايل sonner بيتحمّل بعده وبيرجّع
 * القيمة الافتراضية.
 */
describe("قواعد الـCSS للتوست (من الملف)", () => {
  const CSS = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  const block = CSS.slice(CSS.indexOf("[data-sonner-toaster] {"), CSS.indexOf("body.with-pay-bar"));

  it("الطبقة والتوست مش بيمنعوا الضغط", () => {
    expect(block).toMatch(/\[data-sonner-toaster\],[^{]*\{[^}]*pointer-events: none !important/);
  });

  it("أزرار التوست نفسها شغالة", () => {
    expect(block).toMatch(
      /\[data-sonner-toast\] button,[^{]*\{[^}]*pointer-events: auto !important/,
    );
  });

  it("الإزاحة الافتراضية فوق شريط التنقّل + صف أزرار", () => {
    expect(block).toContain("--offset-bottom: calc(var(--bottom-nav-h, 64px) + 64px) !important");
    expect(block).toContain(
      "--mobile-offset-bottom: calc(var(--bottom-nav-h, 64px) + 64px) !important",
    );
  });

  it("الشاشة اللي حسبت إزاحتها بنفسها بتغلب الافتراضي", () => {
    expect(block).toContain("html[data-toast-lift] [data-sonner-toaster]");
    expect(block).toContain("var(--toast-lift, 84px)");
  });
});
