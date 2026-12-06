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
 * Puts a saved invoice at the top of the lists already on the device.
 *
 * Without this the screens wait for the history to download again before they show what he just
 * saved: the cached list still holds the old rows, and the invoice looks like it never went in.
 * The row goes into every cached list (and replaces the older copy of itself after an edit), newest
 * first, the same order the server returns.
 */
export function rememberInvoice(qc: QueryClient, invoice: Invoice): void {
  const put = (rows: Invoice[]): Invoice[] => {
    const rest = rows.filter((row) => row.id !== invoice.id);
    return [invoice, ...rest].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  };
  for (const key of EXACT_LISTS) {
    if (qc.getQueryData(key) !== undefined) qc.setQueryData<Invoice[]>(key, (rows) => (rows ? put(rows) : rows));
  }
  for (const prefix of PREFIX_LISTS) {
    for (const query of qc.getQueryCache().findAll({ queryKey: [prefix] })) {
      qc.setQueryData<Invoice[]>(query.queryKey, (rows) => (rows ? put(rows) : rows));
    }
  }
}

/**
 * The server-side figures a delete changes: party balances, the home totals, stock, the activity
 * log. Fired in the background and never awaited — waiting for them is what made a delete feel
 * like a download.
 */
export function refreshAfterInvoiceChange(qc: QueryClient): void {
  const keys = [
    "party_balances",
    "party_invoices",
    "party_payments",
    "party_aging",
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

/**
 * A receipt or payment voucher, or a changed opening balance, moves what each party owes and the
 * home totals. Those come from the server, so they must be fetched again or the customers list
 * and the home screen keep showing the old number. Never awaited.
 */
export function refreshAfterMoneyChange(qc: QueryClient): void {
  for (const key of ["payments", "party_payments", "party_balances", "party_aging", "home_summary", "activity_log", "notifications"]) void qc.invalidateQueries({ queryKey: [key] });
}
