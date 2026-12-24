import { round2 } from "./format";
import { lineTotal } from "./line-total";

/**
 * **البنود بعد تطبيق الكتابات المعلّقة** (٢٤ ديسمبر ٢٠٢٦، vc270).
 *
 * خانة الكمية/السعر في شاشة الفاتورة بتأجّل الكتابة للحالة ٢٥٠ مللي (`scheduleItemWrite`). لو
 * المستخدم كتب رقم وداس «حفظ» في أقل من كده، `flushAllItemWrites` كانت بتعمل `setQty` بس — أي
 * تحديث حالة **غير متزامن** — و`saveInner` بيكمّل بـ`items` من رندر قديم. النتيجة: مستند فلوس
 * بيتحفظ بالرقم القديم (مرتجع ١ قطعة بيتحفظ ٥).
 *
 * كل حساب السطر هنا **دالة واحدة** بيكتب بيها الشاشة وبتحسب بيها الحفظ — نفس `lineTotal` ونفس
 * الحقول اللي `setQty`/`setPrice` بيكتبوها، فمستحيل رقمين يختلفوا.
 */
export interface PendingLine {
  qty?: number | string | null;
  price?: number | string | null;
  discount?: number | string | null;
  total?: number | string | null;
}

/** سطر بعد كتابة كمية — نفس `setQty` بالحرف: صفر أو أقل ما بيمسّش السطر، و`maxQty` بيسقّف. */
export function applyQtyWrite<L extends PendingLine>(it: L, qty: number, maxQty?: number): L {
  const q = maxQty !== undefined && qty > maxQty ? maxQty : qty;
  if (!(q > 0)) return it;
  return {
    ...it,
    qty: q,
    total: lineTotal(q, Number(it.price) || 0, Number(it.discount) || 0),
  };
}

/** سطر بعد كتابة سعر — نفس `setPrice` بالحرف (السعر يتقرّب خانتين، والإجمالي على الخام). */
export function applyPriceWrite<L extends PendingLine>(it: L, price: number): L {
  return {
    ...it,
    price: Math.max(round2(price), 0),
    total: lineTotal(Number(it.qty) || 0, Math.max(price, 0), Number(it.discount) || 0),
  };
}

/**
 * القائمة اللي بتروح للحفظ. مفاتيح الكتابات زي `scheduleItemWrite`: `qty:<idx>` أو `price:<idx>`.
 * `maxQtyAt` بياخد سقف المرتجع من الشاشة (`returnable`) عشان الحفظ ما يعدّيش السقف زي الشاشة.
 */
export function applyPendingItemWrites<L extends PendingLine>(
  list: L[],
  pending: Iterable<[string, number]>,
  maxQtyAt?: (line: L, idx: number) => number | undefined,
): L[] {
  let out = list;
  for (const [key, value] of pending) {
    const [kind, rawIdx] = key.split(":");
    const idx = Number(rawIdx);
    if (!Number.isFinite(idx) || idx < 0 || idx >= out.length) continue;
    if (kind === "qty") {
      const cap = maxQtyAt?.(out[idx] as L, idx);
      out = out.map((it, i) => (i === idx ? applyQtyWrite(it, value, cap) : it));
    } else if (kind === "price") {
      out = out.map((it, i) => (i === idx ? applyPriceWrite(it, value) : it));
    }
  }
  return out;
}
