import type { QueryClient } from "@tanstack/react-query";
import type { Invoice } from "./types";

/** What the screens keep in the query cache about invoices, and how to keep it right after a delete. */

/** Cached lists of invoice headers, by exact key. */
const EXACT_LISTS: Array<readonly unknown[]> = [["invoices"], ["invoices_full"]];
/** Cached lists keyed with a parameter (page size, party, period). */
const PREFIX_LISTS = ["invoices_recent", "invoices_page", "party_invoices", "invoices_lines_since"];

/**
 * Drops a deleted invoice from the lists already on the device, so the screens show the right
 * thing without downloading the history again. The totals the server owns (balances, stock,
 * activity) are refreshed separately by refreshAfterInvoiceChange.
 */
export function forgetInvoice(qc: QueryClient, id: string): void {
  const keep = (rows: Invoice[] | undefined) => (rows ? rows.filter((row) => row.id !== id) : rows);
  for (const key of EXACT_LISTS) qc.setQueryData<Invoice[]>(key, keep);
  for (const prefix of PREFIX_LISTS) qc.setQueriesData<Invoice[]>({ queryKey: [prefix] }, keep);
  qc.removeQueries({ queryKey: ["invoice", id] });
  qc.removeQueries({ queryKey: ["invoice_returns", id] });
}

/**
 * The server-side figures a delete changes: party balances, the home totals, stock, the activity
 * log. Fired in the background and never awaited — waiting for them is what made a delete feel
 * like a download.
 */
export function refreshAfterInvoiceChange(qc: QueryClient): void {
  const keys = [
    "party_balances",
    "home_summary",
    "products",
    "product_stock",
    "stock_transfers",
    "activity_log",
    "invoice_items",
    "invoices_lines_since",
    "invoices_recent",
    "invoices_page",
    "notifications",
  ];
  for (const key of keys) void qc.invalidateQueries({ queryKey: [key] });
}
