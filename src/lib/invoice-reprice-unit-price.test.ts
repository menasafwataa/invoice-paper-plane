import { describe, expect, it } from "vitest";
import { repriceUntouchedLines } from "./invoice-reprice";

/**
 * **سطر الكرتونة بيتسعّر بسعر الكرتونة** (٢٩ ديسمبر ٢٠٢٦، مراجع الفواتير).
 *
 * `repriceUntouchedLines` بتملّي السطور اللي سعرها «مش مختار» (صفر، أو سعر الصنف الافتراضي) لما
 * العميل أو قايمة الأسعار توصل. وكانت بتاخد `priceFor(p)` — **سعر وحدة أساس** — بينما مسار الإضافة
 * بيسعّر بـ`autoUnitPrice(p, unit2)` اللي بيرجّع `unit2_price` أو `priceFor × المعامل`.
 *
 * الأثر: سطر كرتونة معامله ١٢ سعره صفر (مسودة طلب من لينك العميل، أو صنف لسه مالوش سعر) كان
 * بيتسعّر **١٢ ضعف أقل** — بضاعة تخرج بسعر القطعة وهي كرتونة.
 *
 * التست بيمشي على الدالة الحقيقية، وبيدّي `next` نفس قاعدة `autoUnitPrice`: المعامل > ١ ⇒ سعر
 * الوحدة التانية، وإلا سعر الأساس.
 */
type Line = { product_id: string; price: number; qty: number; unit_factor?: number | null };

describe("تسعير السطور غير المختارة", () => {
  const product = { id: "p1", price: 20, unit2_price: 240 };

  /** نفس قاعدة `autoUnitPrice` في الشاشة: المعامل > ١ ⇒ سعر الوحدة التانية. */
  const priceForLine = (item: { unit_factor?: number | null }) =>
    (Number(item?.unit_factor) || 1) > 1 ? product.unit2_price : product.price;

  it("سطر كرتونة (معامل ١٢) بياخد سعر الكرتونة ٢٤٠ — مش ٢٠", () => {
    const lines: Line[] = [{ product_id: "p1", price: 0, qty: 1, unit_factor: 12 }];
    const out = repriceUntouchedLines(lines, (_id, it) => priceForLine(it), () => 0);
    expect(out[0]!.price).toBe(240);
  });

  it("سطر قطعة (بلا معامل) بياخد سعر الأساس ٢٠ زي الأول", () => {
    const lines: Line[] = [{ product_id: "p1", price: 0, qty: 3 }];
    const out = repriceUntouchedLines(lines, (_id, it) => priceForLine(it), () => 0);
    expect(out[0]!.price).toBe(20);
  });

  it("سعر كتبه المستخدم ما بيتغيّرش", () => {
    const lines: Line[] = [{ product_id: "p1", price: 195, qty: 1, unit_factor: 12 }];
    const out = repriceUntouchedLines(lines, (_id, it) => priceForLine(it), () => 0);
    expect(out[0]!.price).toBe(195);
  });

  it("السطر بيوصل للدالة بسعره ومعامله — ده اللي بيخلي التمييز ممكن", () => {
    const seen: Array<{ factor?: number | null }> = [];
    const lines: Line[] = [{ product_id: "p1", price: 0, qty: 1, unit_factor: 12 }];
    repriceUntouchedLines(
      lines,
      (_id, it) => {
        seen.push(it as { factor?: number | null });
        return priceForLine(it);
      },
      () => 0,
    );
    expect(Number((seen[0] as { unit_factor?: number }).unit_factor)).toBe(12);
  });
});
