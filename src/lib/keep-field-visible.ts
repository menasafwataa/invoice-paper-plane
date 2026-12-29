import { useEffect } from "react";
import { keyboardInset } from "@/lib/keyboard-inset";

/**
 * **الحقل اللي بتكتب فيه ما يفضلش تحت الكيبورد** (٢٩ ديسمبر ٢٠٢٦، قياس ١.٩.٤٤٧).
 *
 * في شاشة بحث الأصناف على ٣٦٠×٦٤٠: الحقل المتظلل كان `349–391` والكيبورد بيبدأ من `371` — يعني
 * نص الحقل مختفي وانت بتكتب. من أندرويد ١٥ الـWebView ما بقاش بيصغّر النافذة، فالمتصفح مش بيعمل
 * سكرول لوحده.
 *
 * الحل: أول ما حقل ياخد تركيز، نستنى حركة الكيبورد (٣٥٠ مللي) ونقيس المساحة المخفية بنفس دالة
 * `keyboardInset` (اللي بتعتبر أي حاجة أقل من ٨٠ بكسل شريط عنوان مش كيبورد)، ولو الحقل واقف في
 * الجزء المخفي نقرّبه للنص. لو مفيش كيبورد (شاشة كبيرة) الدالة بترجع صفر وما بيحصلش أي سكرول.
 */
export function keepFieldVisible() {
  const el = document.activeElement as HTMLElement | null;
  if (!el || !el.tagName) return;
  const tag = el.tagName.toLowerCase();
  const type = tag === "input" ? ((el as HTMLInputElement).type || "text").toLowerCase() : "";
  const isField = el.isContentEditable || tag === "textarea" || tag === "select" || (tag === "input" && !["checkbox", "radio", "button", "submit", "range", "file"].includes(type));
  if (!isField) return;
  const vv = window.visualViewport;
  if (!vv) return;
  const hidden = keyboardInset(window.innerHeight, vv.offsetTop, vv.height);
  if (hidden <= 0) return;
  const rect = el.getBoundingClientRect();
  const visibleBottom = vv.offsetTop + vv.height;
  // الحقل كله تحت الكيبورد أو جزء منه: نرفعه للنص مرة واحدة.
  if (rect.bottom <= visibleBottom - 8) return;
  el.scrollIntoView({ block: "center", behavior: "auto" });
}

export function useKeepFieldVisible() {
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    let timer: number | undefined;
    const onFocus = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (timer !== undefined) window.clearTimeout(timer);
      // ٣٥٠ مللي: الكيبورد بيرتفع في حدود ٢٥٠–٣٠٠ مللي، والقبل كده الارتفاع لسه مش مقروء.
      timer = window.setTimeout(() => {
        timer = undefined;
        if (document.activeElement === target) keepFieldVisible();
      }, 350);
    };
    const onResize = () => {
      // الكيبورد اللي اتفتح والحقل أصلاً متظلل (فتح بالكيبورد مش باللمس).
      if (document.activeElement && (document.activeElement as HTMLElement).tagName) keepFieldVisible();
    };
    document.addEventListener("focusin", onFocus, true);
    window.visualViewport?.addEventListener("resize", onResize);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("focusin", onFocus, true);
      window.visualViewport?.removeEventListener("resize", onResize);
    };
  }, []);
}
