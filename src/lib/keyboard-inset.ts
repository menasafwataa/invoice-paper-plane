import { useEffect, useState } from "react";

/**
 * **الشيت العائم مكانه فوق الكيبورد، مش تحت آخر الشاشة** (٢٩ ديسمبر ٢٠٢٦، ٤٣٨).
 *
 * القياس على ٤٣٧ في كروم حقيقي (٤١٢×٩١٥، بروفايل فاضي): الشيت بيترسم فعلًا — `top 799 / bottom 915`
 * وجواه «الأصناف لسه ما نزلتش على الجهاز». يعني الشرط اللي بيرسمه سليم، والمشكلة في **مكانه**:
 * `bottom-0` معناها آخر الشاشة، ومن أندرويد ١٥ (edge-to-edge) الـ`adjustResize` ما بقاش بيصغّر
 * نافذة الـWebView — الكيبورد بيغطي آخر الشاشة، فالعنصر اللي عند `bottom-0` موجود ومحدش شايفه.
 *
 * الارتفاع المخفي بيتقاس من `visualViewport` (اللي بيعرف الكيبورد) وبيتحوّل لـ`bottom`. ولو الجهاز
 * بيصغّر النافذة فعلًا الفرق بيطلع صفر، والشيت يفضل في آخر الشاشة زي ما كان.
 */
export function keyboardInset(innerHeight: number, offsetTop: number, height: number): number {
  if (!Number.isFinite(innerHeight) || !Number.isFinite(offsetTop) || !Number.isFinite(height)) return 0;
  const hidden = Math.round(innerHeight - offsetTop - height);
  /**
   * أقل من ٨٠ بكسل مش كيبورد: ده شريط عنوان بيتحرك مع السكرول، ولو حرّكنا الشيت معاه بيترعش.
   * وأي رقم سالب (المتصفح بيرجّع قيم متداخلة) بيبقى صفر — مش `bottom` بالسالب.
   */
  return hidden > 80 ? hidden : 0;
}

export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const update = () => setInset(keyboardInset(window.innerHeight, vv.offsetTop, vv.height));
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);
  return inset;
}
