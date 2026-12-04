import { useEffect, useMemo, useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { invoicesQuery, partyBalancesQuery, productsQuery } from "./data";
import { readQueue, removeQueued, type QueuedInvoice } from "./offline-queue";
import { readWrites, type QueuedWrite } from "./write-queue";
import { currentUserId } from "./session";
import { stockSign } from "./accounting";
import type { Invoice, Product } from "./types";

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
    created_at: new Date(q.createdAt).toISOString(),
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

/** Server party balances plus the effect of invoices still queued on the device. */
export function usePartyBalanceMap(): Map<string, number> {
  const { data: rows } = useSuspenseQuery(partyBalancesQuery());
  const pending = usePendingInvoices();
  return useMemo(() => {
    const map = new Map<string, number>();
    for (const r of rows) map.set(`${r.party_type}:${r.party_id}`, Number(r.balance) || 0);
    for (const inv of pending) {
      if (!inv.party_id) continue;
      const add = (type: "customer" | "supplier", delta: number) => {
        const key = `${type}:${inv.party_id}`;
        map.set(key, (map.get(key) ?? 0) + delta);
      };
      if (inv.invoice_type === "credit_sale" || inv.invoice_type === "cash_sale") add("customer", Number(inv.total) - Number(inv.paid_amount));
      else if (inv.invoice_type === "purchase") add("supplier", Number(inv.total) - Number(inv.paid_amount));
      else if (inv.invoice_type === "sale_return") add("customer", -Number(inv.total));
      else if (inv.invoice_type === "purchase_return") add("supplier", -Number(inv.total));
    }
    return map;
  }, [rows, pending]);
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

/** The queued item writes of the signed-in user; updates when the queue changes. */
export function usePendingProducts(): PendingProduct[] {
  const [uid, setUid] = useState<string | null>(null);
  const [writes, setWrites] = useState<QueuedWrite[]>([]);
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
    const read = () => setWrites(readWrites(uid));
    read();
    window.addEventListener("oqueue-change", read);
    return () => window.removeEventListener("oqueue-change", read);
  }, [uid]);
  return useMemo(() => pendingAsProducts(writes), [writes]);
}

export function useProductsWithPending(): Product[] {
  const { data } = useSuspenseQuery(productsQuery());
  const pending = usePendingInvoices();
  const pendingProducts = usePendingProducts();
  return useMemo(() => mergePendingProducts(applyPendingStock(data, pending), pendingProducts), [data, pending, pendingProducts]);
}

/** Remove a queued invoice the user no longer wants to send. */
export async function discardPending(localId: string) {
  const uid = await currentUserId();
  if (uid) removeQueued(uid, localId);
}
