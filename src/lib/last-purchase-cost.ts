import { useQuery } from "@tanstack/react-query";
import { purchaseCostsFromLines, purchaseLinesFromDevice } from "./purchase-cost-backfill";
import { storedUserId } from "./auth-session";
import { persistedWriteSeq } from "./write-seq";

/**
 * سعر الشراء اللي الكارت بيعرضه.
 *
 * **«الشراء: من غير سعر» بعد فاتورة شراء** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧): الكارت كان بيقرا
 * `products.cost_price` بس. السعر بيتكتب على الصنف وقت حفظ فاتورة الشراء، لكن فيه حالات السعر فيها
 * موجود في الفاتورة والصنف لسه صفر: فاتورة مستوردة، أو كتابة الصنف وقعت/اتأجلت، أو فاتورة اتحفظت قبل
 * ما القاعدة دي تتضاف. القاعدة اللي مينا طالبها: **الكارت يقرا آخر سعر شراء من الفواتير** — نفس قاعدة
 * التصليح (`purchase-cost-backfill`): الأحدث بيكسب، صافي بعد خصم السطر، على الوحدة الأساسية، وصفر
 * مش سعر.
 *
 * السعر اللي على الصنف نفسه بيفضل الأول (هو اللي اتكتب من آخر فاتورة، وبيتعدّل بإيد المستخدم)؛
 * الفواتير بتيجي بديل لما يكون الصنف من غير سعر.
 */

export interface ShownPurchaseCost {
  /** السعر المعروض بالوحدة الأساسية؛ صفر معناها «مفيش سعر مسجّل». */
  value: number;
  /** السعر جه من فواتير الشراء مش من كارت الصنف. */
  fromInvoices: boolean;
}

export function shownPurchaseCost(
  product: { id: string; cost_price?: number | string | null },
  fromInvoices?: Map<string, number> | null,
): ShownPurchaseCost {
  const own = Number(product.cost_price) || 0;
  if (own > 0) return { value: own, fromInvoices: false };
  const fromLines = fromInvoices?.get(product.id) ?? 0;
  if (fromLines > 0) return { value: fromLines, fromInvoices: true };
  return { value: 0, fromInvoices: false };
}

/**
 * **صفر مش سعر — والشاشة ما تكتبهوش** (٣٠ ديسمبر ٢٠٢٦، ١٫٩٫٤٧٩: شاشة الأسعار بتقول «الشراء: ٠ ج.م»
 * لصنف كارت الصنف بيقول عليه «مش مسجّل» — نفس التعارض اللي المفروض اتقفل على ١٫٩٫٤٦٨).
 *
 * `shownPurchaseCost` بترجّع صفر لما مفيش سعر مسجّل، واللي بيطبع الرقم على طول بيحوّل «مش عارف» إلى
 * «ببلاش». الدالة دي بترجّع `null` في الحالة دي، والشاشة تكتب «مش مسجّل».
 */
export function purchaseCostOrNull(shown: ShownPurchaseCost): number | null {
  return Number(shown?.value) > 0 ? Number(shown.value) : null;
}

/**
 * آخر سعر شراء لكل صنف من فواتير الشراء اللي **على الجهاز** (مش من السيرفر): الشاشة لازم تشتغل
 * أوفلاين، والفواتير ببنودها موجودة على الجهاز أصلًا.
 */
export async function devicePurchaseCosts(): Promise<Map<string, number> | null> {
  /**
   * **خريطة سعر الشراء بتتحسب مرة وتتحفظ** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد: المخزون ١٬٠٩٠ مللي ×8).
   *
   * الحساب كان بيقرا **كل بنود الجهاز** (٥٤٬٢٨٧ سطر) عشان يطلّع منها ١٤٬٠١٢ سطر شراء — وده بيحصل
   * كل ما الشاشة تحتاجه، و٢٨٢ من ٣٩١ صنف عندهم `cost_price = 0` فالشاشة بتحتاجه دايمًا.
   *
   * الخريطة بتتحفظ مع **بصمة الكتابة** (`persistedWriteSeq`): أي فاتورة شراء تتحفظ أو تتعدّل أو
   * تتشال بتزوّد البصمة، فالخريطة بتبقى قديمة وبتتحسب تاني. السعر المعروض على الشاشة هو نفسه قبل
   * وبعد — الحفظ بيوفّر القراءة، مش بيغيّر الرقم.
   */
  const uid = storedUserId();
  const cached = readPurchaseCostCache(uid);
  if (cached) return cached;
  const lines = await purchaseLinesFromDevice();
  if (!lines) return null;
  const map = purchaseCostsFromLines(lines);
  writePurchaseCostCache(uid, map);
  return map;
}

/**
 * خريطة سعر الشراء محفوظة على الجهاز، مربوطة ببصمة الكتابة. البصمة اتغيّرت ⇒ `null` ⇒ إعادة حساب.
 */
const PURCHASE_COST_KEY = (userId: string) => `purchasecosts:v1:${userId}`;

function readPurchaseCostCache(userId: string | null | undefined): Map<string, number> | null {
  if (!userId || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(PURCHASE_COST_KEY(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { seq?: number; map?: Record<string, number> };
    if (!parsed || !parsed.map) return null;
    if (Number(parsed.seq) !== persistedWriteSeq(userId)) return null;
    const out = new Map<string, number>();
    for (const [id, value] of Object.entries(parsed.map)) {
      const n = Number(value);
      if (id && Number.isFinite(n) && n > 0) out.set(id, n);
    }
    return out;
  } catch {
    return null;
  }
}

function writePurchaseCostCache(userId: string | null | undefined, map: Map<string, number>): void {
  if (!userId || typeof localStorage === "undefined") return;
  try {
    const flat: Record<string, number> = {};
    for (const [id, value] of map) flat[id] = value;
    localStorage.setItem(PURCHASE_COST_KEY(userId), JSON.stringify({ seq: persistedWriteSeq(userId), map: flat }));
  } catch {
    // التخزين رفض: بنحسب كل مرة. مفيش رقم بيتغيّر.
  }
}

/** الكاش واحد للشاشة كلها؛ الفواتير ما بتتغيّرش كل ثانية، وإعادة القراءة بعد كل تعديل مش مطلوبة. */
export function useInvoicePurchaseCosts(enabled: boolean) {
  return useQuery({
    queryKey: ["purchase-costs-from-invoices"],
    queryFn: devicePurchaseCosts,
    enabled,
    staleTime: 60_000,
  });
}
