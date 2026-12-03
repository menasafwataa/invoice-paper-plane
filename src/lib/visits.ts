import type { NewInvoice } from "./data";

/**
 * A sale for a customer is a visit for that day.
 *
 * The visits screen is the rep's route: which customers were seen and which are left. An invoice
 * for a customer is the strongest evidence he was there, so it counts as the visit — once per
 * customer per day, and a visit he logged himself is never touched.
 */
// Loaded lazily so the pure helpers below stay usable without a Supabase client (tests, offline screens).
const visitsTable = async () => {
  const { supabase } = await import("@/integrations/supabase/client");
  return (supabase.from as unknown as (t: string) => any)("customer_visits");
};

export function startOfLocalDay(at: Date = new Date()): Date {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate());
}

export function isSameLocalDay(when: number | string | Date, now: Date = new Date()): boolean {
  const d = when instanceof Date ? when : new Date(when);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

/** The customer an invoice visits, or null: only a sale to a named customer is a visit. */
export function customerOfInvoice(inv: Pick<NewInvoice, "invoice_type" | "party_id" | "party_name">): { id: string; name: string } | null {
  if (inv.invoice_type !== "cash_sale" && inv.invoice_type !== "credit_sale") return null;
  if (!inv.party_id) return null;
  return { id: inv.party_id, name: (inv.party_name ?? "").trim() || "—" };
}

/** True when that customer already has a visit on the invoice's local day. */
export async function hasVisitOn(customerId: string, at: Date): Promise<boolean> {
  const start = startOfLocalDay(at);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const { data, error } = await (await visitsTable())
    .select("id")
    .eq("customer_id", customerId)
    .gte("visited_at", start.toISOString())
    .lt("visited_at", end.toISOString())
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

/**
 * Records the visit a sale invoice implies; returns true when one was written.
 * A second invoice for the same customer that day writes nothing, so replaying a queued invoice
 * cannot produce a duplicate visit.
 */
export async function recordVisitForInvoice(inv: NewInvoice, at: Date = new Date()): Promise<boolean> {
  const customer = customerOfInvoice(inv);
  if (!customer) return false;
  if (await hasVisitOn(customer.id, at)) return false;
  const { error } = await (await visitsTable()).insert({
    customer_id: customer.id,
    customer_name: customer.name,
    note: null,
    visited_at: at.toISOString(),
  });
  if (error) throw error;
  return true;
}
