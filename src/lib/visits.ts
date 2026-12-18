import { cairoDay } from "./cairo-time";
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

/**
 * The same calendar day in Cairo, not on the phone: «شوفت مين النهاردة» has to answer with the day
 * the reports and the database are counting in. A phone on another timezone used to say a customer
 * seen at 23:30 was seen yesterday.
 */
export function isSameCairoDay(when: number | string | Date, now: Date = new Date()): boolean {
  return cairoDay(when) === cairoDay(now);
}

export type VisitInvoice = Pick<NewInvoice, "invoice_type" | "party_id" | "party_name">;

/** The customer an invoice visits, or null: only a sale to a named customer is a visit. */
export function customerOfInvoice(inv: VisitInvoice): { id: string; name: string } | null {
  if (inv.invoice_type !== "cash_sale" && inv.invoice_type !== "credit_sale") return null;
  if (!inv.party_id) return null;
  return { id: inv.party_id, name: (inv.party_name ?? "").trim() || "—" };
}

/**
 * The customer id for an invoice typed with a new name.
 *
 * An invoice typed with a name that is not a saved customer yet goes out with no party_id; the
 * database creates the customer while saving it. The saved invoice carries the id, but an invoice
 * sent from the offline queue does not, so the customer is looked up by the exact name.
 */
async function customerIdByName(name: string): Promise<string | null> {
  const { supabase } = await import("@/integrations/supabase/client");
  const { data, error } = await (supabase.from as unknown as (t: string) => any)("customers").select("id,name").ilike("name", name).limit(1);
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : null;
  return row?.id ?? null;
}

/** True when that customer already has a visit on the invoice's Cairo day. */
export async function hasVisitOn(customerId: string, at: Date): Promise<boolean> {
  // النافذة واسعة يوم زيادة، والتصفية النهائية بتوقيت القاهرة.
  //
  // كانت بتقيس نص الليل بتوقيت الموبايل (`startOfLocalDay`)، والشاشة اللي بتعرض «شوفت مين
  // النهاردة» بتعدّ بالنهاردة بتوقيت القاهرة (`isSameCairoDay`). على موبايل بتوقيت تاني، زيارة
  // الساعة ٢٣:٣٠ القاهرة كانت بتتحسب يوم تاني، فالفواتير التانية بتكتب زيارات مكررة لنفس اليوم.
  const day = cairoDay(at);
  const when = new Date(at).getTime();
  if (!Number.isFinite(when) || !day) return false;
  const start = new Date(when - 36 * 60 * 60 * 1000);
  const end = new Date(when + 36 * 60 * 60 * 1000);
  const { data, error } = await (await visitsTable())
    .select("id,visited_at")
    .eq("customer_id", customerId)
    .gte("visited_at", start.toISOString())
    .lt("visited_at", end.toISOString());
  if (error) throw error;
  return Array.isArray(data) && data.some((row: { visited_at?: string | null }) => cairoDay(row.visited_at ?? "") === day);
}

/**
 * Records the visit a sale invoice implies; returns true when one was written.
 * A second invoice for the same customer that day writes nothing, so replaying a queued invoice
 * cannot produce a duplicate visit.
 */
export async function recordVisitForInvoice(inv: VisitInvoice, at: Date = new Date()): Promise<boolean> {
  let customer = customerOfInvoice(inv);
  if (!customer && (inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale")) {
    const name = (inv.party_name ?? "").trim();
    const id = name ? await customerIdByName(name) : null;
    if (id) customer = { id, name };
  }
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
