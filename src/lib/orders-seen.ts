import { useCallback, useEffect, useMemo, useState } from "react";
import { currentUserId } from "./session";
import type { Order } from "./types";

/**
 * Orders he has not opened yet, per device and per user, kept across reloads.
 *
 * Client-side on purpose: the mark says «this phone has shown me this order», which is a fact about
 * the device, not about the order. The orders list already comes from the device copy, so the badge
 * works with no connection. If the mark ever has to follow a person to another phone, that is a
 * column and its own change.
 */
const KEY = (uid: string) => `orders-seen-v1:${uid}`;

function read(uid: string): string[] {
  try {
    const raw = localStorage.getItem(KEY(uid));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function write(uid: string, ids: string[]) {
  try {
    localStorage.setItem(KEY(uid), JSON.stringify(ids));
  } catch {
    /* private mode: the badge just will not remember across reloads */
  }
}

/** An order that still waits for him: not invoiced, not canceled, and not opened yet. */
export function isUnseenOrder(order: Order, seen: Set<string>): boolean {
  if (seen.has(order.id)) return false;
  if (order.status === "canceled") return false;
  return !order.invoice_id && order.status !== "done";
}

/** The waiting orders he has not opened. */
export function unseenOrders(orders: Order[], seen: string[]): Order[] {
  const set = new Set(seen);
  return orders.filter((o) => isUnseenOrder(o, set));
}

/**
 * The seen mark for the signed-in user, and the orders it says are still new.
 * `markSeen` is what the orders screen calls when he opens it.
 */
export function useOrdersSeen(orders: Order[] | undefined) {
  const [uid, setUid] = useState<string | null>(null);
  const [seen, setSeen] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    void currentUserId().then((id) => {
      if (!alive) return;
      setUid(id);
      setSeen(id ? read(id) : []);
    });
    return () => {
      alive = false;
    };
  }, []);

  const markSeen = useCallback(
    (ids: string[]) => {
      if (!uid || ids.length === 0) return;
      setSeen((current) => {
        const next = [...new Set([...current, ...ids])];
        write(uid, next);
        return next;
      });
    },
    [uid],
  );

  const unseen = useMemo(() => unseenOrders(orders ?? [], seen), [orders, seen]);
  return { unseen, unseenCount: unseen.length, markSeen };
}
