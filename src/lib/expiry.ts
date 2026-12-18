/**
 * «قرب ينتهي»: بنود الشرا اللي تاريخ انتهائها قرّب أو عدّى.
 *
 * الحساب على الجهاز من مستنداته — أوفلاين. **البند اللي مالوش تاريخ ما بيدخلش**: ما بنخترعش تاريخ.
 * والأيام بتتحسب **بالأيام القاهرية** (`cairoDay`)، مش بساعات الجهاز، عشان يوم الانتهاء يبقى واحد
 * على كل موبايل.
 */
import { cairoDay, addDays } from "./cairo-time";
import type { Invoice, InvoiceItem } from "./types";

export interface ExpiringLine {
  productId: string | null;
  productName: string;
  unit: string;
  qty: number;
  expiry: string;
  /** أيام فاضلة: سالب = عدّى، صفر = بينتهي النهاردة. */
  daysLeft: number;
  /** اسم المورد صاحب آخر شراء للبند. */
  supplier: string | null;
  invoiceId: string;
}

/**
 * @param days مدى التنبيه بالأيام (٣٠ افتراضي).
 * @returns الأقرب انتهاءً الأول. البند المنتهي بيظهر برقم سالب — ما بيتشالش، لأنه أهم من اللي جاي.
 */
export function expiringLines(
  invoices: ReadonlyArray<Invoice>,
  days = 30,
  today = cairoDay(new Date()),
): ExpiringLine[] {
  const out: ExpiringLine[] = [];
  for (const inv of invoices) {
    if (inv.invoice_type !== "purchase") continue;
    for (const it of (inv.invoice_items ?? []) as InvoiceItem[]) {
      const expiry = it.expiry_date;
      if (!expiry) continue;
      const left = daysBetween(today, expiry);
      if (left > days) continue;
      out.push({
        productId: it.product_id ?? null,
        productName: it.product_name,
        unit: it.unit,
        qty: Number(it.qty) || 0,
        expiry,
        daysLeft: left,
        supplier: inv.party_name ?? null,
        invoiceId: inv.id,
      });
    }
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft || a.productName.localeCompare(b.productName, "ar"));
}

/** عدد الأيام من `from` لـ`to` (سالب لو `to` فات). بالأيام القاهرية. */
export function daysBetween(from: string, to: string): number {
  const a = new Date(`${from}T12:00:00+02:00`).getTime();
  const b = new Date(`${to}T12:00:00+02:00`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/** الجملة اللي تظهر على الشاشة والتنبيه. */
export function expiryLabel(daysLeft: number): string {
  if (daysLeft < 0) return `انتهى من ${Math.abs(daysLeft)} يوم`;
  if (daysLeft === 0) return "بينتهي النهاردة";
  if (daysLeft === 1) return "بينتهي بكرة";
  return `فاضل ${daysLeft} يوم`;
}

/** تاريخ أول يوم في المدى — للفلترة على الشاشة. */
export function expiryWindowStart(days: number, today = cairoDay(new Date())): string {
  return addDays(today, days);
}
