import { useEffect, useMemo, useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { expensesQuery, invoicesQuery, partyBalancesQuery, paymentsQuery, productsQuery, warehousesQuery } from "./data";
import { readQueue, removeQueued, type QueuedInvoice } from "./offline-queue";
import { readWrites, type QueuedWrite } from "./write-queue";
import { currentUserId } from "./session";
import { stockSign } from "./accounting";
import type { PartyBalances } from "./accounting";
import type { Expense, Invoice, Payment, Product, Warehouse } from "./types";

/** An invoice saved on the device that has not reached the server yet (no real number). */
export type PendingInvoice = Invoice & { pending: true; localId: string; lastError?: string | undefined };

export function pendingAsInvoices(queue: QueuedInvoice[]): PendingInvoice[] {
  // An edit is not a new invoice: it changes one that is already on the server.
  return queue.filter((q) => q.kind !== "update" && !q.invoiceSent).map((q) => ({
    id: q.localId,
    localId: q.localId,
    pending: true as const,
    lastError: q.lastError,
    number: null,
    invoice_type: q.invoice.invoice_type,
    party_id: q.invoice.party_id,
    party_name: q.invoice.party_name,
    party_phone: null,
    subtotal: q.invoice.subtotal,
    discount: q.invoice.discount,
    extra_charges: q.invoice.extra_charges ?? [],
    extra_total: (q.invoice.extra_charges ?? []).reduce((s, e) => s + (Number(e.amount) || 0), 0),
    total: q.invoice.total,
    // The extra payment counts as paid too: the balance formula then lowers the old balance by it.
    paid_amount: (q.invoice.invoice_type === "cash_sale" ? q.invoice.total : q.invoice.paid_amount) + (q.extraPayment?.amount ?? 0),
    notes: q.invoice.notes,
    stock_applied: false,
    ref_invoice_id: q.invoice.ref_invoice_id ?? null,
    warehouse_id: q.invoice.warehouse_id ?? null,
    // The invoice's own day, which is the day it was written unless he dated it back. The queue's
    // timestamp is only when it was made, and using it put an offline invoice on today's list and
    // then moved it to another day the moment it synced.
    created_at: q.invoice.created_at ?? new Date(q.createdAt).toISOString(),
    invoice_items: q.items.map((it) => ({ ...it, total: Number(it.total) || Math.round(Number(it.qty) * Number(it.price) * (1 - (Number(it.discount) || 0) / 100) * 100) / 100 })),
  }));
}

/** Product list with the stock effect of queued invoices applied (display only; the server stays the truth). */
export function applyPendingStock(products: Product[], pending: PendingInvoice[]): Product[] {
  if (pending.length === 0) return products;
  const delta = new Map<string, number>();
  for (const inv of pending) {
    const sign = stockSign(inv.invoice_type);
    for (const it of inv.invoice_items ?? []) {
      if (!it.product_id) continue;
      delta.set(it.product_id, (delta.get(it.product_id) ?? 0) + sign * Number(it.qty) * (Number(it.unit_factor) || 1));
    }
  }
  return products.map((p) => (delta.has(p.id) ? { ...p, qty: Number(p.qty) + (delta.get(p.id) ?? 0) } : p));
}

/**
 * The orders whose invoice is still on the device. Converting one of them again would make a second
 * invoice for the same sale, so the orders screen holds them until the queue sends them.
 */
export function usePendingOrderIds(): Set<string> {
  const [uid, setUid] = useState<string | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    void currentUserId().then((id) => {
      if (alive) setUid(id);
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!uid) return undefined;
    const read = () =>
      setIds(readQueue(uid).filter((q) => !!q.orderId && !q.invoiceSent).map((q) => q.orderId as string));
    read();
    window.addEventListener("oqueue-change", read);
    return () => window.removeEventListener("oqueue-change", read);
  }, [uid]);
  return useMemo(() => new Set(ids), [ids]);
}

/** The quotations whose invoice is still on the device: converting one again would invoice it twice. */
export function usePendingQuotationIds(): Set<string> {
  const [uid, setUid] = useState<string | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    void currentUserId().then((id) => {
      if (alive) setUid(id);
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!uid) return undefined;
    const read = () =>
      setIds(readQueue(uid).filter((q) => !!q.quotationId && !q.invoiceSent).map((q) => q.quotationId as string));
    read();
    window.addEventListener("oqueue-change", read);
    return () => window.removeEventListener("oqueue-change", read);
  }, [uid]);
  return useMemo(() => new Set(ids), [ids]);
}

/** The queued invoices of the signed-in user; updates when the queue changes. */
export function usePendingInvoices(): PendingInvoice[] {
  const [uid, setUid] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueuedInvoice[]>([]);
  useEffect(() => {
    let alive = true;
    // The device knows who is signed in; the auth API does not answer with no connection.
    void currentUserId().then((id) => {
      if (alive) setUid(id);
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!uid) return undefined;
    const read = () => setQueue(readQueue(uid));
    read();
    window.addEventListener("oqueue-change", read);
    return () => window.removeEventListener("oqueue-change", read);
  }, [uid]);
  return useMemo(() => pendingAsInvoices(queue), [queue]);
}

/** Server invoices plus the ones still waiting to be sent. */
export function useInvoicesWithPending(): Invoice[] {
  const { data } = useSuspenseQuery(invoicesQuery());
  const pending = usePendingInvoices();
  return useMemo(() => (pending.length ? [...pending, ...data] : data), [data, pending]);
}

/** The writes waiting on the device, kept live so a queued row shows up the moment it is made. */
function useQueuedWrites(): QueuedWrite[] {
  const [uid, setUid] = useState<string | null>(null);
  const [writes, setWrites] = useState<QueuedWrite[]>([]);
  useEffect(() => {
    let alive = true;
    void currentUserId().then((id) => { if (alive) setUid(id); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!uid) return undefined;
    const read = () => setWrites(readWrites(uid));
    read();
    window.addEventListener("oqueue-change", read);
    return () => window.removeEventListener("oqueue-change", read);
  }, [uid]);
  return writes;
}

/**
 * A receipt or a payment saved with no connection: the device gave it its id before the first
 * attempt, so it can be listed, opened and printed exactly like one that reached the server.
 */
export function pendingAsPayments(writes: QueuedWrite[]): Payment[] {
  return writes
    .filter((w) => w.op === "payment")
    .map((w) => ({
      ...(w as Extract<QueuedWrite, { op: "payment" }>).args,
      id: w.clientId,
      created_at: new Date(w.createdAt).toISOString(),
    })) as Payment[];
}

export function pendingAsExpenses(writes: QueuedWrite[]): Expense[] {
  return writes
    .filter((w) => w.op === "expense")
    .map((w) => ({
      ...(w as Extract<QueuedWrite, { op: "expense" }>).args,
      id: w.clientId,
      created_at: new Date(w.createdAt).toISOString(),
    })) as Expense[];
}

export function usePendingPayments(): Payment[] {
  const writes = useQueuedWrites();
  return useMemo(() => pendingAsPayments(writes), [writes]);
}

export function usePendingExpenses(): Expense[] {
  const writes = useQueuedWrites();
  return useMemo(() => pendingAsExpenses(writes), [writes]);
}

/** Warehouses made on the device: they belong in the list and in every picker at once. */
export function pendingAsWarehouses(writes: QueuedWrite[]): Warehouse[] {
  return writes
    .filter((w) => w.op === "warehouse")
    .map((w) => {
      const args = (w as Extract<QueuedWrite, { op: "warehouse" }>).args;
      return { id: w.clientId, name: args.name, kind: "vehicle" as const, member_id: args.memberId, created_at: new Date(w.createdAt).toISOString() };
    });
}

export function usePendingWarehouses(): Warehouse[] {
  const writes = useQueuedWrites();
  return useMemo(() => pendingAsWarehouses(writes), [writes]);
}

/** Every warehouse, including the ones still on the device. */
export function useWarehousesWithPending(): Warehouse[] {
  const { data } = useSuspenseQuery(warehousesQuery());
  const pending = usePendingWarehouses();
  return useMemo(() => (pending.length ? [...data, ...pending] : data), [data, pending]);
}

/** Counted quantities from approved stocktakes that have not reached the server yet. */
export function usePendingStockCounts(): Map<string, number> {
  const writes = useQueuedWrites();
  return useMemo(() => {
    const map = new Map<string, number>();
    for (const w of writes) if (w.op === "stock_count") map.set(w.args.id, w.args.qty);
    return map;
  }, [writes]);
}

/** Every voucher, including the ones still on the device. What the vouchers screen and the accounts read. */
export function usePaymentsWithPending(): Payment[] {
  const { data } = useSuspenseQuery(paymentsQuery());
  const pending = usePendingPayments();
  return useMemo(() => (pending.length ? [...pending, ...data] : data), [data, pending]);
}

/** Every expense, including the ones still on the device. */
export function useExpensesWithPending(): Expense[] {
  const { data } = useSuspenseQuery(expensesQuery());
  const pending = usePendingExpenses();
  return useMemo(() => (pending.length ? [...pending, ...data] : data), [data, pending]);
}

/** Server party balances plus the effect of invoices still queued on the device. */
export function usePartyBalanceMap(): PartyBalances {
  const { data: server } = useSuspenseQuery(partyBalancesQuery());
  const pending = usePendingInvoices();
  const pendingPayments = usePendingPayments();
  return useMemo(() => {
    const map = new Map<string, number>();
    for (const r of server.rows) map.set(`${r.party_type}:${r.party_id}`, Number(r.balance) || 0);
    const add = (type: "customer" | "supplier", partyId: string, delta: number) => {
      const key = `${type}:${partyId}`;
      map.set(key, (map.get(key) ?? 0) + delta);
    };
    for (const inv of pending) {
      if (!inv.party_id) continue;
      const bump = (type: "customer" | "supplier", delta: number) => add(type, inv.party_id!, delta);
      if (inv.invoice_type === "credit_sale" || inv.invoice_type === "cash_sale") bump("customer", Number(inv.total) - Number(inv.paid_amount));
      else if (inv.invoice_type === "purchase") bump("supplier", Number(inv.total) - Number(inv.paid_amount));
      else if (inv.invoice_type === "sale_return") bump("customer", -Number(inv.total));
      else if (inv.invoice_type === "purchase_return") bump("supplier", -Number(inv.total));
    }
    // Money collected or paid on the device lowers the balance the same way it will once it is sent.
    for (const pay of pendingPayments) {
      if (!pay.party_id) continue;
      add(pay.party_type === "supplier" ? "supplier" : "customer", pay.party_id, -Number(pay.amount));
    }
    return { map, withOpening: server.withOpening };
  }, [server, pending, pendingPayments]);
}

/** Products with queued invoices' stock effect applied. */
/** An item typed or corrected on the device that has not reached the server yet. */
export type PendingProduct = Product & { pending: true; lastError?: string | undefined };

/** True for a row the list is showing from the device, not from the server. */
export function isPendingProduct(p: Product): p is PendingProduct {
  return (p as PendingProduct).pending === true;
}

/** The queued item writes, as rows the list can show: a new item appears, an edit replaces its row. */
export function pendingAsProducts(writes: QueuedWrite[]): PendingProduct[] {
  return writes
    .filter((w): w is Extract<QueuedWrite, { op: "product" }> => w.op === "product")
    .map((w) => ({
      ...(w.args.payload as Omit<Product, "id" | "created_at">),
      // A new item already has its id: the one the queue will send, so a retry lands on the same row.
      id: w.args.id ?? w.clientId,
      created_at: new Date(w.createdAt).toISOString(),
      pending: true as const,
      lastError: w.lastError,
    }));
}

/** Server items, the queued item writes laid over them, and the stock of queued invoices. */
export function mergePendingProducts(products: Product[], pending: PendingProduct[]): Product[] {
  if (pending.length === 0) return products;
  const queued = new Map(pending.map((p) => [p.id, p]));
  const out = products.map((p) => {
    const edit = queued.get(p.id);
    return edit ? { ...p, ...edit } : p;
  });
  const known = new Set(products.map((p) => p.id));
  return [...pending.filter((p) => !known.has(p.id)), ...out];
}

/**
 * إيقاف صنف أو رجوعه، لسه على الجهاز: لكل صنف آخر كتابة اتسجّلت، عشان آخر قرار هو اللي يظهر.
 */
export function pendingStops(writes: QueuedWrite[]): Map<string, string | null> {
  const m = new Map<string, string | null>();
  for (const w of writes) if (w.op === "product_stop") m.set(w.args.id, w.args.stoppedAt);
  return m;
}

/** The list shows a stop (or a restore) that is still waiting on the device the same way it will once it lands. */
export function applyPendingStops(products: Product[], stops: Map<string, string | null>): Product[] {
  if (stops.size === 0) return products;
  return products.map((p) => (stops.has(p.id) ? { ...p, stopped_at: stops.get(p.id) ?? null } : p));
}

/** The queued item writes of the signed-in user; updates when the queue changes. */
export function usePendingProducts(): PendingProduct[] {
  const writes = useQueuedWrites();
  return useMemo(() => pendingAsProducts(writes), [writes]);
}

export function useProductsWithPending(): Product[] {
  const { data } = useSuspenseQuery(productsQuery());
  const pending = usePendingInvoices();
  const writes = useQueuedWrites();
  return useMemo(
    () => applyPendingStops(mergePendingProducts(applyPendingStock(data, pending), pendingAsProducts(writes)), pendingStops(writes)),
    [data, pending, writes],
  );
}

/** Remove a queued invoice the user no longer wants to send. */
export async function discardPending(localId: string) {
  const uid = await currentUserId();
  if (uid) removeQueued(uid, localId);
}
