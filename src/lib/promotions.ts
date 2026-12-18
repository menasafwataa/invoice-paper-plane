import type { InvoiceItem, Promotion } from "./types";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Is the promotion usable on this day (yyyy-mm-dd)? */
export function promoActive(p: Promotion, today: string): boolean {
  if (!p.active) return false;
  if (p.starts_on && today < p.starts_on) return false;
  if (p.ends_on && today > p.ends_on) return false;
  return true;
}

export function promoLabel(p: Pick<Promotion, "min_qty" | "kind" | "value">): string {
  const q = Number(p.min_qty);
  if (p.kind === "percent") return `${q}+ ⇒ ${Number(p.value)}%`;
  if (p.kind === "amount") return `${q}+ ⇒ -${Number(p.value)}`;
  return `${q} + ${Number(p.value)}`;
}

function benefit(p: Promotion, base: number, gross: number, unitPrice: number): number {
  if (p.kind === "percent") return (gross * Number(p.value)) / 100;
  if (p.kind === "amount") return Math.min(gross, Number(p.value) * base);
  return Math.floor(base / Number(p.min_qty)) * Number(p.value) * unitPrice;
}

const isFreeLine = (it: InvoiceItem) => it.promo_kind === "bonus" && Number(it.price) === 0;

/**
 * Applies the best qualifying quantity promotion to every sale line.
 * Idempotent: running it again on its own output changes nothing. A discount the rep typed by hand
 * stays unless the promotion gives more. Free bonus units are added as separate price-0 lines.
 */
export function applyPromotions(items: InvoiceItem[], promos: Promotion[], units: Map<string, { unit: string }>, today: string): InvoiceItem[] {
  const out: InvoiceItem[] = [];
  const bonus: InvoiceItem[] = [];
  for (const raw of items) {
    if (isFreeLine(raw)) continue; // rebuilt below
    let it = raw;
    const qty = Number(it.qty) || 0;
    const price = Number(it.price) || 0;
    const factor = Number(it.unit_factor) || 1;
    const base = qty * factor;
    const gross = qty * price;
    const hadPromo = !!it.promo_name;
    const manual = !hadPromo && (Number(it.discount) || 0) > 0;
    const cands = it.product_id && price > 0 ? promos.filter((p) => p.product_id === it.product_id && promoActive(p, today) && base >= Number(p.min_qty)) : [];
    let best: Promotion | null = null;
    let bestVal = 0;
    for (const p of cands) {
      const b = benefit(p, base, gross, price / factor);
      if (b > bestVal) { best = p; bestVal = b; }
    }
    if (best && (!manual || (best.kind !== "bonus" && bestVal > gross - lineTotalPct(qty, price, Number(it.discount) || 0)))) {
      if (best.kind === "bonus") {
        const free = Math.floor(base / Number(best.min_qty)) * Number(best.value);
        it = { ...it, discount: 0, total: r2(gross), promo_id: best.id, promo_name: best.name || promoLabel(best), promo_kind: "bonus", promo_discount: 0 };
        out.push(it);
        const prod = units.get(it.product_id as string);
        bonus.push({ product_id: it.product_id, product_name: it.product_name, unit: prod?.unit ?? it.unit, qty: free, price: 0, total: 0, discount: 0, unit_factor: 1, promo_id: best.id, promo_name: best.name || promoLabel(best), promo_kind: "bonus", promo_discount: r2(free * (price / factor)) });
        continue;
      }
      const pct = best.kind === "percent" ? Number(best.value) : Math.min(100, (Number(best.value) * base * 100) / gross);
      const total = lineTotalPct(qty, price, pct);
      // Four decimals: an amount-off promotion is turned into a percentage, and two decimals let the line
      // total drift by up to half a pound on a big line, so the invoice differed from «-value per unit».
      it = { ...it, discount: Math.round(pct * 10000) / 10000, total: lineTotalPct(qty, price, Math.round(pct * 10000) / 10000), promo_id: best.id, promo_name: best.name || promoLabel(best), promo_kind: best.kind, promo_discount: r2(gross - total) };
      it.promo_discount = r2(gross - it.total);
    } else if (hadPromo) {
      // No longer qualifies (quantity dropped, offer ended): back to the plain price.
      it = { ...it, discount: 0, total: r2(gross), promo_id: null, promo_name: null, promo_kind: null, promo_discount: 0 };
    }
    out.push(it);
  }
  return [...out, ...bonus];
}

function lineTotalPct(qty: number, price: number, pct: number): number {
  const d = Math.min(Math.max(pct || 0, 0), 100);
  // **نفس تقريب Postgres**: `round(qty*price*(1-disc/100), 2)` على `numeric` — دقيق. الحساب
  // بالـfloat بيدّي 476.42499999999995 لـ10 × 50.15 بخصم ٥٪، فيقرّب لتحت 476.42، والسيرفر يطلع
  // 476.43 — الشاشة والفاتورة بعد الحفظ برقمين (١٨ ديسمبر ٢٠٢٦). التنظيف قبل التقريب بيمنع ضوضاء
  // الـfloat بس، ومش بيغيّر أي رقم حقيقي.
  const raw = Number((qty * price * (1 - d / 100)).toFixed(6));
  return Math.round(raw * 100) / 100;
}

/** The nearest offer a line has not reached yet (for the "add N more" hint). */
export function nextPromo(it: InvoiceItem, promos: Promotion[], today: string): { promo: Promotion; missing: number } | null {
  if (!it.product_id || it.promo_name) return null;
  const base = (Number(it.qty) || 0) * (Number(it.unit_factor) || 1);
  let best: { promo: Promotion; missing: number } | null = null;
  // **الوحدة اللي السطر مكتوب بيها**: العرض «٢٤+ هدية» وصنف الكرتونة ١٢ — كتب ١ كرتونة، فالناقص
  // ١٢ وحدة أساس = **كرتونة واحدة**. قبل كده الرسالة كانت بتقول «أضف ١٢ كمان» والرقم قدامه بالكراتين.
  const factor = Math.max(Number(it.unit_factor) || 1, 1);
  for (const p of promos) {
    if (p.product_id !== it.product_id || !promoActive(p, today) || base >= Number(p.min_qty)) continue;
    const missingBase = Number(p.min_qty) - base;
    const missing = Math.max(Math.ceil(missingBase / factor), 1);
    if (!best || missing < best.missing) best = { promo: p, missing };
  }
  return best;
}
