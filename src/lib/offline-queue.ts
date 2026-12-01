import type { InvoiceItem } from "./types";
import type { NewInvoice } from "./data";

/**
 * Invoices saved with no connection wait here (localStorage, per user) and are sent
 * one by one, oldest first, when the connection returns. The server gives each one its
 * real invoice number, totals and stock effect when it arrives. Only NEW invoices are
 * queued; edits and deletes need a connection.
 */
export interface QueuedInvoice {
  localId: string;
  createdAt: number;
  invoice: NewInvoice;
  items: InvoiceItem[];
  attempts: number;
  lastError?: string;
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

export function enqueueInvoice(userId: string, invoice: NewInvoice, items: InvoiceItem[], now = Date.now()): QueuedInvoice {
  const entry: QueuedInvoice = {
    localId: `L-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: now,
    invoice,
    items,
    attempts: 0,
  };
  write(userId, [...readQueue(userId), entry]);
  return entry;
}

export interface FlushResult {
  sent: number;
  failed: number;
  remaining: number;
}

/** Sends queued invoices oldest first. Stops at the first network failure; a rejected invoice is kept with its error. */
export async function flushQueue(
  userId: string,
  send: (inv: NewInvoice, items: InvoiceItem[]) => Promise<unknown>,
  isOnline: () => boolean = () => (typeof navigator === "undefined" ? true : navigator.onLine),
): Promise<FlushResult> {
  let queue = readQueue(userId);
  let sent = 0;
  let failed = 0;
  for (const entry of [...queue].sort((a, b) => a.createdAt - b.createdAt)) {
    if (!isOnline()) break;
    try {
      await send(entry.invoice, entry.items);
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
  return { sent, failed, remaining: queue.length };
}

export function removeQueued(userId: string, localId: string) {
  write(userId, readQueue(userId).filter((q) => q.localId !== localId));
}
