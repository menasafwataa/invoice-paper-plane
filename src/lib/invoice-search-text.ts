import type { Invoice } from "./types";
import { INVOICE_TYPE_LABELS } from "./types";
import { formatMoney, invoiceNo } from "./format";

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

/** Local calendar day (yyyy-mm-dd). */
export function dayOf(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function searchTextFor(inv: Invoice, day: string = dayOf(inv.created_at)): string {
  const sig = `${inv.number}|${inv.party_name}|${inv.invoice_type}|${day}|${inv.total}`;
  const hit = kept.get(inv.id);
  if (hit && hit.sig === sig) return hit.text;
  const [y, m, d] = day.split("-");
  const text = [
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
  kept.set(inv.id, { sig, text });
  return text;
}

/** Forgets the kept text. For tests: the map is process-wide on purpose. */
export function forgetSearchText(): void {
  kept.clear();
}
