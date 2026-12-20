import type { Invoice } from "./types";

/**
 * The number of an invoice as something that can be ordered: the digits at the end of it
 * («ق-00012» is 12, «10632» is 10632). null when there are none.
 */
export function numberTail(number: string | number | null | undefined): number | null {
  const m = /(\d+)\s*$/.exec(String(number ?? ""));
  return m ? Number(m[1]) : null;
}

export function numberOf(inv: Pick<Invoice, "number">): number | null {
  return numberTail(inv.number);
}

/**
 * Newest first. Invoices that carry the same time (an import stamps a whole day with noon, and an
 * invoice made on the day with a date picked by hand does the same) are told apart by their number,
 * the higher one being the later one, and last by id so the order never changes between two looks.
 */
export function compareNewest(a: Pick<Invoice, "created_at" | "number" | "id">, b: Pick<Invoice, "created_at" | "number" | "id">): number {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
  const na = numberOf(a);
  const nb = numberOf(b);
  if (na !== null && nb !== null && na !== nb) return nb - na;
  if (na !== null && nb === null) return -1;
  if (na === null && nb !== null) return 1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** The exact opposite order, so «الأقدم» is «الأحدث» read backwards. */
export function compareOldest(a: Pick<Invoice, "created_at" | "number" | "id">, b: Pick<Invoice, "created_at" | "number" | "id">): number {
  return compareNewest(b, a);
}

export function newestFirst<T extends { created_at?: string | null }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
}
