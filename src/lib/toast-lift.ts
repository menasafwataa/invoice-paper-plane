import { useEffect } from "react";

/**
 * التوست ما يغطّيش صف الأزرار.
 *
 * مينا شاف الرسالة بتقع فوق الأزرار وتمنع الضغط عليها (٢٣ ديسمبر ٢٠٢٦، ومراجعة بناء ٧ في ٢٧ ديسمبر
 * قاستها تاني: «التوست بيقع فوق صف الأزرار ويمنع الضغط عليه وهو ظاهر»). التوست مكانه تحت في النص،
 * والإزاحة الثابتة (٨٤ بكسل) كانت بتعدّي شريط التنقّل وتقع على أول صف أزرار فوقه.
 *
 * القاعدة: الإزاحة = ارتفاع الشريط اللي تحت (شريط تنقّل أو شريط أزرار ثابت) + مساحة صف أزرار كامل،
 * وبحد أدنى الإزاحة القديمة. الأرقام بتتقاس من العناصر نفسها، مش من أرقام مكتوبة في الكود.
 */

/** أقل إزاحة مقبولة: فوق شريط التنقّل مباشرة. */
export const TOAST_MIN_LIFT = 84;

/** مساحة صف أزرار واحد فوق الشريط (زرار ٤٤ + هامشه) — التوست يقعد فوقه مش عليه. */
export const TOAST_ROW_CLEARANCE = 64;

/** الإزاحة بالبكسل من تحت الشاشة، من ارتفاع أعلى شريط ثابت موجود. */
export function toastLiftPx(barHeight: number | null | undefined): number {
  const h = Number(barHeight);
  if (!Number.isFinite(h) || h <= 0) return TOAST_MIN_LIFT;
  return Math.max(TOAST_MIN_LIFT, Math.round(h) + TOAST_ROW_CLEARANCE);
}

/**
 * بيتنادى من أي شاشة فيها شريط أزرار ثابت: بيقيس ارتفاعه ويحط `--toast-lift` على `<html>`،
 * و`styles.css` بتقراها في إزاحة التوست. القياس بيكمّل مع تغيّر الارتفاع (سطر تحذير بيظهر، زرار
 * زيادة)، ولما الشاشة تتقفل الإزاحة بترجع لأصلها.
 */
export function useToastLift(ref: { current: HTMLElement | null }, active = true): void {
  useEffect(() => {
    if (!active) return undefined;
    const el = ref.current;
    if (!el || typeof window === "undefined") return undefined;
    const apply = () => {
      const px = toastLiftPx(el.getBoundingClientRect().height);
      document.documentElement.style.setProperty("--toast-lift", `${px}px`);
      document.documentElement.setAttribute("data-toast-lift", "");
    };
    apply();
    if (typeof ResizeObserver === "undefined") return () => clearLift();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => {
      ro.disconnect();
      clearLift();
    };
  }, [ref, active]);
}

function clearLift(): void {
  if (typeof document === "undefined") return;
  document.documentElement.removeAttribute("data-toast-lift");
  document.documentElement.style.removeProperty("--toast-lift");
}
