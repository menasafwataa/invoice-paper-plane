import { partyBalanceMap } from "./accounting";
import { storedUserId } from "./auth-session";
import { readSavedEntryNamed } from "./offline-cache";
import type { Invoice, InvoiceItem, Party, Payment } from "./types";

export interface DeviceCounts {
  invoices: number;
  payments: number;
  invoice_items: number;
  customers: number;
  suppliers: number;
  customerBalance: number;
  supplierBalance: number;
  invoiceTotal: number;
  paymentTotal: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function deviceCounts(userId: string | null = storedUserId()): Promise<DeviceCounts> {
  const list = <T>(name: string) =>
    userId ? readSavedEntryNamed<T[]>(userId, name).then((e) => e?.data).catch(() => undefined) : Promise.resolve(undefined);
  const [invoices, payments, items, customers, suppliers] = await Promise.all([
    list<Invoice>("invoices"),
    list<Payment>("payments"),
    list<InvoiceItem>("invoice_items"),
    list<Party>("customers"),
    list<Party>("suppliers"),
  ]);
  const inv = Array.isArray(invoices) ? invoices : [];
  const pay = Array.isArray(payments) ? payments : [];
  const balances = partyBalanceMap(inv, pay);
  const sum = (type: "customer" | "supplier") => {
    let total = 0;
    for (const [key, value] of balances) if (key.startsWith(`${type}:`)) total += value;
    return round2(total);
  };
  return {
    invoices: inv.length,
    payments: pay.length,
    invoice_items: Array.isArray(items) ? items.length : 0,
    customers: Array.isArray(customers) ? customers.length : 0,
    suppliers: Array.isArray(suppliers) ? suppliers.length : 0,
    customerBalance: sum("customer"),
    supplierBalance: sum("supplier"),
    invoiceTotal: round2(inv.reduce((n, row) => n + (Number(row.total) || 0), 0)),
    paymentTotal: round2(pay.reduce((n, row) => n + (Number(row.amount) || 0), 0)),
  };
}

export function deviceCountsLine(c: DeviceCounts): string {
  return [
    `فواتير ${c.invoices}`,
    `سندات ${c.payments}`,
    `بنود ${c.invoice_items}`,
    `عملاء ${c.customers}`,
    `موردين ${c.suppliers}`,
    `مجموع أرصدة العملاء ${c.customerBalance}`,
    `مجموع أرصدة الموردين ${c.supplierBalance}`,
    `مجموع الفواتير ${c.invoiceTotal}`,
    `مجموع السندات ${c.paymentTotal}`,
  ].join(" · ");
}
