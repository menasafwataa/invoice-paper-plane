import type { Invoice } from "./types";
import { INVOICE_TYPE_LABELS } from "./types";
import { formatMoney, invoiceNo } from "./format";
import { cairoDay } from "./cairo-time";
import { normalizeArabicName } from "./party-search";

/**
 * The text one invoice is searched by, kept until a field it is built from changes.
 *
 * Building it means a formatter and two string joins per invoice: on his 10k invoices that is
 * ~35 ms of blocked main thread on a laptop and ~150 ms on a mid-range phone, and it was paid
 * again every time he came back to the invoices screen - the screen he moves in and out of most.
 * Rows are never changed in place (an edit arrives as a new row), so the signature below is
 * enough to notice one.
 */
const kept = new Map<string, { sig: string; text: string }>();

/**
 * The day the invoice is searched by: Cairo's day, the same one the reports and the DB count it on.
 * The device's own day put a 23:30 sale in tomorrow's search on a phone with another timezone.
 */
export function dayOf(iso: string | Date): string {
  return cairoDay(iso);
}

export function searchTextFor(inv: Invoice, day: string = dayOf(inv.created_at)): string {
  const sig = `${inv.number}|${inv.party_name}|${inv.invoice_type}|${day}|${inv.total}`;
  const hit = kept.get(inv.id);
  if (hit && hit.sig === sig) return hit.text;
  const [y, m, d] = day.split("-");
  const plain = [
    invoiceNo(inv.number),
    inv.number,
    inv.party_name,
    INVOICE_TYPE_LABELS[inv.invoice_type],
    day,
    `${d}/${m}/${y}`,
    `${d}/${m}`,
    String(inv.total),
    formatMoney(inv.total),
  ]
    .join(" ")
    .toLowerCase();
  // **نفس الاسم بحروف مختلفة مش بيتلاقى**: البحث كان على النص الخام، فـ«احمد» ما بيلاقيش
  // «أحمد محمود» — عميل موجود و«0 فاتورة» (١٨ ديسمبر ٢٠٢٦). النص بقى فيه النسخة الخام
  // والنسخة الموحّدة جنب بعض، فكلمة البحث تتطابق مع أي منهم (والقوايم التانية اللي بتقرأ
  // النص ده ما بتتغيّرش).
  const text = `${plain} ${normalizeArabicName(plain)}`;
  kept.set(inv.id, { sig, text });
  return text;
}

/** Forgets the kept text. For tests: the map is process-wide on purpose. */
export function forgetSearchText(): void {
  kept.clear();
}

/**
 * فهرس البحث لقايمة فواتير — محسوب مرة واحدة لكل قايمة، ومش بيتحسب غير لما حد يبحث.
 *
 * كان بيتحسب مع أول رسم لشاشة الفواتير على كل فاتورة على الجهاز: ٣٨ ألف فاتورة × ٧ تعبيرات
 * عربية = كتلة ٢٩٥ مللي في الانتقال للقايمة من غير ما حد يكتب حرف (٢٠ ديسمبر ٢٠٢٦). الفهرس
 * محفوظ بمفتاح القايمة نفسها، فالتكلفة بتتحصل مرة واحدة عند أول بحث.
 */
let searchIndexCache = new WeakMap<Invoice[], Map<string, string>>();

export function invoiceSearchIndex(invoices: Invoice[]): Map<string, string> {
  const hit = searchIndexCache.get(invoices);
  if (hit) return hit;
  const map = new Map<string, string>();
  for (const inv of invoices) map.set(inv.id, normalizeArabicName(searchTextFor(inv)));
  searchIndexCache.set(invoices, map);
  return map;
}

/** كلمة البحث بعد التوحيد — بتتحسب مرة واحدة للخانة، مش مرة لكل فاتورة. */
export function searchNeedle(text: string): string {
  return normalizeArabicName(text.trim().toLowerCase());
}

/**
 * هل الفاتورة دي ضمن البحث؟ من غير كلمة بحث كل الفواتير ضمن البحث (زي الأول بالحرف).
 * الفهرس ممكن يكون null (لسه ما اتحسبش) — ساعتها مفيش تطابق، واللي بينادي بيحسبه الأول.
 */
export function invoiceMatchesSearch(index: Map<string, string> | null, inv: Invoice, needle: string): boolean {
  if (!needle) return true;
  return (index?.get(inv.id) ?? "").includes(needle);
}

/** Forgets the kept index. For tests: the map is process-wide on purpose. */
export function forgetSearchIndex(): void {
  // WeakMap مفيش فيها clear: بنستبدلها بواحدة جديدة.
  searchIndexCache = new WeakMap();
}
