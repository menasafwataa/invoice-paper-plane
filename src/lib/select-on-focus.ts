import { useRef } from "react";

/**
 * **دوسة على خانة رقم بتحدد القيمة القديمة** (قاعدة مينا، ٨ ديسمبر ٢٠٢٦: «لما أدوس على خانة السعر أو
 * الكمية القيمة القديمة تتحدد، وأكتب على طول»).
 *
 * الخانات العادية (`Input`) في شاشة الفاتورة كانت بتسيب المؤشر جنب الرقم: خانة السعر جاية «42» من
 * الصنف، وكتابة «5» بتعمل «425» — والرقم الغلط بيتحفظ. `NumberField` عنده السلوك ده من زمان، وده
 * نفس اللي بيعمله لخانات مكتوبة كـ`Input` عادي.
 *
 * **التحديد في `onFocus` لوحده مش كفاية** (مقاس في متصفح، مش مفترض): المتصفح بيحط المؤشر جوّه الخانة
 * بعد الحدث فالاختيار بيتلغي. فبنعيد التحديد في الإطار اللي بعده، وبنمنع رفعة الإصبع اللي بعدها من
 * تحريك المؤشر. الدوسة التانية بترجع المؤشر عادي، فاللي عايز يعدّل رقم واحد يقدر.
 */
export function useSelectAllOnFocus(): {
  onFocus: (e: { currentTarget: HTMLInputElement }) => void;
  onMouseUp: (e: { preventDefault: () => void }) => void;
} {
  const keepSelection = useRef(false);
  return {
    onFocus: (e) => {
      const el = e.currentTarget;
      keepSelection.current = el.value !== "";
      if (!keepSelection.current) return;
      el.select();
      const again = () => {
        if (typeof document !== "undefined" && document.activeElement === el && el.selectionStart === el.selectionEnd) {
          el.select();
        }
      };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(again);
      else setTimeout(again, 0);
    },
    onMouseUp: (e) => {
      if (keepSelection.current) {
        keepSelection.current = false;
        e.preventDefault();
      }
    },
  };
}
