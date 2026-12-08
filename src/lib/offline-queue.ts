import type { InvoiceItem, PaidPart } from "./types";
import { isNetworkFailure, userFacingError } from "./offline-errors";

/** A lost connection is the normal case offline, not a failure worth putting on the card. */
const note = (e: unknown): string | undefined => (isNetworkFailure(e) ? undefined : userFacingError(e));
import type { NewInvoice } from "./data";

/**
 * Invoices saved with no connection wait here (localStorage, per user) and are sent
 * one by one, oldest first, when the connection returns. The server gives each new one its
 * real invoice number, totals and stock effect when it arrives.
 *
 * A NEW invoice and an EDIT to an existing one both queue. An edit carries the invoice's
 * server id and replaces any earlier edit of the same invoice, so an invoice is never sent
 * twice and only its last state reaches the server. Deletes still need a connection.
 */
export interface QueuedInvoice {
  localId: string;
  createdAt: number;
  /** "create" (default) makes a new invoice; "update" changes the invoice named by invoiceId. */
  kind?: "create" | "update";
  /** The server invoice an edit changes. */
  invoiceId?: string;
  invoice: NewInvoice;
  items: InvoiceItem[];
  attempts: number;
  lastError?: string;
  /** Money paid above the invoice total: recorded as a payment against the old balance. */
  extraPayment?: QueuedPayment;
  /** The invoice itself already reached the server; only the extra payment is left to send. */
  invoiceSent?: boolean;
  /**
   * The order this invoice was made from. The order is marked invoiced when the invoice lands, so a
   * sale made with no signal cannot be invoiced a second time from the same order.
   */
  orderId?: string;
  /** The quotation this invoice was made from, marked converted when the invoice lands. */
  quotationId?: string;
  /**
   * The split of what was paid, when this edit moved the paid amount. It is written on the invoice
   * after the update lands, the same way a saved edit writes it: an edit that only fixes a price
   * leaves the stored split alone, so it is absent here. Null clears it.
   */
  paidParts?: PaidPart[] | null;
}

export interface QueuedPayment {
  party_type: "customer" | "supplier";
  party_id: string | null;
  party_name: string | null;
  amount: number;
  notes: string | null;
  method?: string | null;
  reference?: string | null;
}

const KEY = (userId: string) => `oqueue-v1:${userId}`;

function storage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function parseQueue(text: string | null): QueuedInvoice[] {
  if (!text) return [];
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? (v as QueuedInvoice[]).filter((q) => q && q.localId && q.invoice && Array.isArray(q.items)) : [];
  } catch {
    return [];
  }
}

export function readQueue(userId: string): QueuedInvoice[] {
  return parseQueue(storage()?.getItem(KEY(userId)) ?? null);
}

function write(userId: string, q: QueuedInvoice[]) {
  storage()?.setItem(KEY(userId), JSON.stringify(q));
  if (typeof window !== "undefined") window.dispatchEvent(new Event("oqueue-change"));
}

export function enqueueInvoice(userId: string, invoice: NewInvoice, items: InvoiceItem[], now = Date.now(), extraPayment?: QueuedPayment, key?: string, orderId?: string, quotationId?: string): QueuedInvoice {
  const entry: QueuedInvoice = {
    // A key from the screen keeps the same save key for a retry that already reached the server.
    localId: key ?? `L-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: now,
    invoice,
    items,
    attempts: 0,
    ...(extraPayment ? { extraPayment } : {}),
    ...(orderId ? { orderId } : {}),
    ...(quotationId ? { quotationId } : {}),
  };
  // The same key is the same save: parking it twice (before the request, and again after a failure)
  // must leave one entry, never two sends.
  write(userId, [...readQueue(userId).filter((q) => q.localId !== entry.localId), entry]);
  return entry;
}

/**
 * Gives a queued invoice the number it will keep, when it does not have one yet. Used when a block of
 * numbers arrives after the invoice was already saved on the device, so the copy waiting to be sent
 * carries the same number the paper shows. Never replaces a number that is already there.
 */
export function setQueuedNumber(userId: string, localId: string, number: string): boolean {
  const q = readQueue(userId);
  const i = q.findIndex((x) => x.localId === localId);
  const entry = q[i];
  if (!entry || entry.invoice.number) return false;
  q[i] = { ...entry, invoice: { ...entry.invoice, number } };
  write(userId, q);
  return true;
}

/**
 * Queues an edit to an invoice that already exists on the server. One entry per invoice: editing
 * the same invoice twice before the connection returns leaves the last state, not two sends.
 */
export function enqueueInvoiceUpdate(
  userId: string,
  invoiceId: string,
  invoice: NewInvoice,
  items: InvoiceItem[],
  now = Date.now(),
  paidParts?: PaidPart[] | null,
): QueuedInvoice {
  const entry: QueuedInvoice = {
    localId: `U-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: now,
    kind: "update",
    invoiceId,
    invoice,
    items,
    attempts: 0,
    ...(paidParts === undefined ? {} : { paidParts }),
  };
  const rest = readQueue(userId).filter((q) => !(q.kind === "update" && q.invoiceId === invoiceId));
  write(userId, [...rest, entry]);
  return entry;
}

/** The edit waiting for this invoice, if any (the screens show the edited state from it). */
export function queuedUpdateFor(queue: QueuedInvoice[], invoiceId: string): QueuedInvoice | undefined {
  return queue.find((q) => q.kind === "update" && q.invoiceId === invoiceId);
}

export interface FlushResult {
  /** New invoices that reached the server. */
  sent: number;
  /** Edits to existing invoices that reached the server. */
  updated: number;
  failed: number;
  remaining: number;
}

/** Sends queued invoices oldest first. Stops at the first network failure; a rejected invoice is kept with its error. */
export async function flushQueue(
  userId: string,
  send: (inv: NewInvoice, items: InvoiceItem[], localId: string, payment?: QueuedPayment) => Promise<unknown>,
  isOnline: () => boolean = () => (typeof navigator === "undefined" ? true : navigator.onLine),
  sendPayment?: (p: QueuedPayment) => Promise<unknown>,
  sendUpdate?: (id: string, inv: NewInvoice, items: InvoiceItem[], paidParts?: PaidPart[] | null) => Promise<unknown>,
): Promise<FlushResult> {
  let queue = readQueue(userId);
  let sent = 0;
  let updated = 0;
  let failed = 0;
  for (const entry of [...queue].sort((a, b) => a.createdAt - b.createdAt)) {
    if (!isOnline()) break;
    // An edit needs the invoice's server id and an update call. Without one it waits rather than
    // going out as a new invoice, which would double what the customer owes.
    if (entry.kind === "update") {
      if (!sendUpdate || !entry.invoiceId) continue;
      try {
        await sendUpdate(entry.invoiceId, entry.invoice, entry.items, entry.paidParts);
        queue = queue.filter((q) => q.localId !== entry.localId);
        write(userId, queue);
        updated++;
      } catch (e) {
        failed++;
        const why = note(e);
        queue = queue.map((q) => (q.localId === entry.localId ? ({ ...q, attempts: q.attempts + 1, lastError: why } as QueuedInvoice) : q));
        write(userId, queue);
        if (!isOnline()) break;
      }
      continue;
    }
    try {
      if (!entry.invoiceSent) {
        // The entry id is the save key: if an earlier attempt already landed, this returns that invoice.
        await send(entry.invoice, entry.items, entry.localId, entry.extraPayment);
        // The payment went in the same call, so there is nothing left to send for this entry.
      } else if (entry.extraPayment && sendPayment) {
        // Older entries whose invoice went out before the payment did.
        await sendPayment(entry.extraPayment);
      }
      queue = queue.filter((q) => q.localId !== entry.localId);
      write(userId, queue);
      sent++;
    } catch (e) {
      failed++;
      queue = queue.map((q) => (q.localId === entry.localId ? { ...q, attempts: q.attempts + 1, lastError: String((e as Error)?.message ?? e).slice(0, 200) } : q));
      write(userId, queue);
      if (!isOnline()) break;
    }
  }
  return { sent, updated, failed, remaining: queue.length };
}

export function removeQueued(userId: string, localId: string) {
  write(userId, readQueue(userId).filter((q) => q.localId !== localId));
}
