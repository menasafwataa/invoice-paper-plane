import { useEffect, useMemo, useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { invoicesQuery, partyBalancesQuery, productsQuery } from "./data";
import { readQueue, removeQueued, type QueuedInvoice } from "./offline-queue";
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
    void supabase.auth.getSession().then(({ data }) => {
      if (alive) setUid(data.session?.user.id ?? null);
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
export function useProductsWithPending(): Product[] {
  const { data } = useSuspenseQuery(productsQuery());
  const pending = usePendingInvoices();
  return useMemo(() => applyPendingStock(data, pending), [data, pending]);
}

/** Remove a queued invoice the user no longer wants to send. */
export async function discardPending(localId: string) {
  const { data } = await supabase.auth.getSession();
  const uid = data.session?.user.id;
  if (uid) removeQueued(uid, localId);
}
