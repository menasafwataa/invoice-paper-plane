import type { Invoice, InvoiceType, Payment, PartyType, Product, Expense } from "./types";
import { INVOICE_TYPE_LABELS } from "./types";

import { t } from "./i18n";

/** Stock direction: purchases and sale returns add stock; sales and purchase returns remove it. */
export function stockSign(type: InvoiceType): 1 | -1 {
  return type === "purchase" || type === "sale_return" ? 1 : -1;
}

/**
 * Party balance. Customer: what they owe us. Supplier: what we owe them.
 * Opening balance + unpaid part of their invoices − returns − payments.
 */
export function partyBalance(
  partyId: string,
  opening: number,
  invoices: Invoice[],
  payments: Payment[],
  partyType: PartyType,
): number {
  let bal = Number(opening) || 0;
  const mainTypes: InvoiceType[] = partyType === "customer" ? ["credit_sale", "cash_sale"] : ["purchase"];
  const returnType: InvoiceType = partyType === "customer" ? "sale_return" : "purchase_return";
  for (const inv of invoices) {
    if (inv.party_id !== partyId) continue;
    if (inv.invoice_type === returnType) bal -= Number(inv.total);
    else if (mainTypes.includes(inv.invoice_type)) bal += Number(inv.total) - Number(inv.paid_amount);
  }
  for (const p of payments) {
    if (p.party_id !== partyId || p.party_type !== partyType) continue;
    bal -= Number(p.amount);
  }
  return bal;
}

export interface StatementRow {
  date: string;
  label: string;
  debit: number;
  credit: number;
  balance: number;
  invoiceId?: string;
}

export function statementRows(
  partyId: string,
  opening: number,
  invoices: Invoice[],
  payments: Payment[],
  partyType: PartyType,
): StatementRow[] {
  const mainTypes: InvoiceType[] = partyType === "customer" ? ["credit_sale", "cash_sale"] : ["purchase"];
  const returnType: InvoiceType = partyType === "customer" ? "sale_return" : "purchase_return";
  const rows: Omit<StatementRow, "balance">[] = [];
  for (const inv of invoices) {
    if (inv.party_id !== partyId) continue;
    if (inv.invoice_type === returnType) {
      rows.push({ date: inv.created_at, label: `${INVOICE_TYPE_LABELS[inv.invoice_type]} ${inv.number ?? ""}`.trim(), debit: 0, credit: Number(inv.total), invoiceId: inv.id });
    } else if (mainTypes.includes(inv.invoice_type)) {
      const net = Number(inv.total) - Number(inv.paid_amount);
      if (net > 0) rows.push({ date: inv.created_at, label: `${INVOICE_TYPE_LABELS[inv.invoice_type]} ${inv.number ?? ""}`.trim(), debit: net, credit: 0, invoiceId: inv.id });
    }
  }
  for (const p of payments) {
    if (p.party_id !== partyId || p.party_type !== partyType) continue;
    rows.push({ date: p.created_at, label: partyType === "supplier" ? t("سند صرف") : t("سند قبض"), debit: 0, credit: Number(p.amount) });
  }
  rows.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const all: Omit<StatementRow, "balance">[] = [];
  if (Number(opening) !== 0) all.push({ date: "", label: t("رصيد افتتاحي"), debit: Number(opening) > 0 ? Number(opening) : 0, credit: Number(opening) < 0 ? -Number(opening) : 0 });
  all.push(...rows);
  let running = 0;
  return all.map((r) => {
    running += r.debit - r.credit;
    return { ...r, balance: running };
  });
}

export type ReportRange = "today" | "month" | "all";

export function inRange(iso: string, range: ReportRange, now = new Date()): boolean {
  const d = new Date(iso);
  if (range === "today") return d.toDateString() === now.toDateString();
  if (range === "month") return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  return true;
}

export interface Report {
  sales: number;
  returns: number;
  purchases: number;
  cashIn: number;
  creditOut: number;
  expenses: number;
  grossProfit: number;
  netProfit: number;
  count: number;
}

export function buildReport(invoices: Invoice[], expenses: Expense[], products: Product[], range: ReportRange, now = new Date()): Report {
  const r: Report = { sales: 0, returns: 0, purchases: 0, cashIn: 0, creditOut: 0, expenses: 0, grossProfit: 0, netProfit: 0, count: 0 };
  const costMap = new Map<string, number>();
  for (const p of products) costMap.set(p.id, Number(p.cost_price) || 0);
  for (const inv of invoices) {
    if (!inRange(inv.created_at, range, now)) continue;
    const total = Number(inv.total);
    if (inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale") {
      r.sales += total;
      r.count++;
      if (inv.invoice_type === "cash_sale") r.cashIn += Number(inv.paid_amount) || total;
      else {
        r.cashIn += Number(inv.paid_amount) || 0;
        r.creditOut += total - (Number(inv.paid_amount) || 0);
      }
      // Profit on sales: line revenue minus cost, less any invoice discount
      for (const it of inv.invoice_items ?? []) {
        const cost = costMap.get(it.product_id ?? "") ?? 0;
        r.grossProfit += Number(it.total) - Number(it.qty) * cost;
      }
      r.grossProfit -= Number(inv.discount) || 0;
    } else if (inv.invoice_type === "sale_return") {
      r.returns += total;
      for (const it of inv.invoice_items ?? []) {
        const cost = costMap.get(it.product_id ?? "") ?? 0;
        r.grossProfit -= Number(it.total) - Number(it.qty) * cost;
      }
    } else if (inv.invoice_type === "purchase") {
      r.purchases += total;
    } else if (inv.invoice_type === "purchase_return") {
      r.purchases -= total;
    }
  }
  r.expenses = expenses.filter((e) => inRange(e.created_at, range, now)).reduce((s, e) => s + Number(e.amount), 0);
  r.netProfit = r.grossProfit - r.expenses;
  return r;
}

export interface Movement {
  invoiceId: string;
  number: string | null;
  date: string;
  type: InvoiceType;
  party: string | null;
  price: number;
  total: number;
  inQty: number;
  outQty: number;
}

export function productMovements(productId: string, invoices: Invoice[]): Movement[] {
  const rows: Movement[] = [];
  for (const inv of invoices) {
    for (const it of inv.invoice_items ?? []) {
      if (it.product_id !== productId) continue;
      const qty = Number(it.qty);
      const incoming = stockSign(inv.invoice_type) === 1;
      rows.push({
        invoiceId: inv.id,
        number: inv.number,
        date: inv.created_at,
        type: inv.invoice_type,
        party: inv.party_name,
        price: Number(it.price),
        total: Number(it.total),
        inQty: incoming ? qty : 0,
        outQty: incoming ? 0 : qty,
      });
    }
  }
  rows.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return rows;
}

/** Last price each product was sold at to a given party (newest sale wins). */
export function lastPartyPrices(partyId: string, invoices: Invoice[]): Map<string, number> {
  const map = new Map<string, number>();
  const sorted = [...invoices]
    .filter((i) => i.party_id === partyId && (i.invoice_type === "cash_sale" || i.invoice_type === "credit_sale"))
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  for (const inv of sorted) for (const it of inv.invoice_items ?? []) if (it.product_id) map.set(it.product_id, Number(it.price));
  return map;
}

export interface InvoiceBalance {
  previous: number;
  /** Change this invoice makes to the party's balance (returns are negative). */
  effect: number;
  /** Unpaid part of this invoice alone (0 for returns). */
  remaining: number;
  current: number;
}

/** Party account as of an invoice: balance before it, its effect, and the balance right after it. */
export function invoiceBalance(
  invoice: Invoice,
  opening: number,
  invoices: Invoice[],
  payments: Payment[],
  partyType: PartyType,
): InvoiceBalance {
  const isReturn = invoice.invoice_type === "sale_return" || invoice.invoice_type === "purchase_return";
  const total = Number(invoice.total) || 0;
  const paid = Number(invoice.paid_amount) || 0;
  const remaining = isReturn ? 0 : total - paid;
  const effect = isReturn ? -total : remaining;
  if (!invoice.party_id) return { previous: 0, effect, remaining, current: effect };
  const at = new Date(invoice.created_at).getTime();
  const before = (d: string) => new Date(d).getTime() < at;
  const previous = partyBalance(
    invoice.party_id,
    opening,
    invoices.filter((i) => i.id !== invoice.id && before(i.created_at)),
    payments.filter((p) => before(p.created_at)),
    partyType,
  );
  return { previous, effect, remaining, current: previous + effect };
}

/** Limit statement rows to a date range (yyyy-mm-dd, inclusive); earlier rows collapse into one carried-forward row. */
export function statementInRange(rows: StatementRow[], from: string, to: string): StatementRow[] {
  const localDay = (iso: string) => {
    if (!iso) return "";
    const d = new Date(iso);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const out: StatementRow[] = [];
  let carried: number | null = null;
  for (const r of rows) {
    const d = localDay(r.date);
    if (from && (!d || d < from)) {
      carried = r.balance;
      continue;
    }
    if (to && d && d > to) break;
    out.push(r);
  }
  if (carried !== null) {
    out.unshift({ date: "", label: t("رصيد سابق"), debit: carried > 0 ? carried : 0, credit: carried < 0 ? -carried : 0, balance: carried });
  }
  return out;
}
