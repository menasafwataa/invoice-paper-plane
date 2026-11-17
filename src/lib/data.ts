import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { AppSettings, Expense, Invoice, InvoiceItem, InvoiceType, Party, PartyKind, Payment, Product } from "./types";

type TableName = "products" | "customers" | "suppliers" | "invoices" | "payments" | "expenses";

/** Reads every row (the data API returns at most 1000 rows per request). */
async function fetchAllRows<T>(table: TableName, select: string, order: string, ascending: boolean): Promise<T[]> {
  const pageSize = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from(table)
      .select(select)
      .order(order, { ascending })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data ?? []) as unknown as T[];
    out.push(...rows);
    if (rows.length < pageSize) break;
  }
  return out;
}

export const productsQuery = () =>
  queryOptions({ queryKey: ["products"], queryFn: () => fetchAllRows<Product>("products", "*", "name", true) });

export const partiesQuery = (kind: PartyKind) =>
  queryOptions({ queryKey: [kind], queryFn: () => fetchAllRows<Party>(kind, "*", "name", true) });

export const invoicesQuery = () =>
  queryOptions({
    queryKey: ["invoices"],
    queryFn: () => fetchAllRows<Invoice>("invoices", "*, invoice_items(*)", "created_at", false),
  });

export const paymentsQuery = () =>
  queryOptions({ queryKey: ["payments"], queryFn: () => fetchAllRows<Payment>("payments", "*", "created_at", false) });

export const expensesQuery = () =>
  queryOptions({ queryKey: ["expenses"], queryFn: () => fetchAllRows<Expense>("expenses", "*", "created_at", false) });

export const invoiceQuery = (id: string) =>
  queryOptions({
    queryKey: ["invoice", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("invoices").select("*, invoice_items(*)").eq("id", id).maybeSingle();
      if (error) throw error;
      return (data ?? null) as Invoice | null;
    },
  });

export const settingsQuery = () =>
  queryOptions({
    queryKey: ["settings"],
    queryFn: async (): Promise<AppSettings> => {
      const { data, error } = await supabase.from("app_settings").select("*").maybeSingle();
      if (error) throw error;
      if (data) return data as AppSettings;
      const { data: created, error: insErr } = await supabase.from("app_settings").insert({}).select("*").single();
      if (insErr) throw insErr;
      return created as AppSettings;
    },
  });

export async function saveSettings(patch: Partial<Omit<AppSettings, "user_id">>) {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) throw new Error("not signed in");
  const { error } = await supabase.from("app_settings").update(patch).eq("user_id", u.user.id);
  if (error) throw error;
}

export interface NewInvoice {
  invoice_type: InvoiceType;
  party_id: string | null;
  party_name: string;
  subtotal: number;
  discount: number;
  total: number;
  paid_amount: number;
  notes: string | null;
}

export async function saveInvoice(invoice: NewInvoice, items: InvoiceItem[]): Promise<Invoice> {
  const { data, error } = await supabase.rpc("save_invoice", {
    p_invoice: invoice as never,
    p_items: items.map((i) => ({ product_id: i.product_id, product_name: i.product_name, unit: i.unit, qty: i.qty, price: i.price, total: i.total })) as never,
  });
  if (error) throw error;
  return data as unknown as Invoice;
}

export async function deleteInvoice(id: string) {
  const { error } = await supabase.rpc("delete_invoice", { p_id: id });
  if (error) throw error;
}

export async function upsertProduct(id: string | null, payload: Omit<Product, "id" | "created_at">) {
  const { error } = id
    ? await supabase.from("products").update(payload).eq("id", id)
    : await supabase.from("products").insert(payload);
  if (error) throw error;
}

/** Creates products typed directly in an invoice; returns their ids by name. */
export async function createProducts(rows: Array<{ name: string; unit: string; cost_price: number; sale_price: number }>) {
  const { data, error } = await supabase
    .from("products")
    .insert(rows.map((r) => ({ ...r, code: null, qty: 0, min_qty: 0 })))
    .select("id, name");
  if (error) throw error;
  return (data ?? []) as Array<{ id: string; name: string }>;
}

export async function deleteRow(table: TableName, id: string) {
  const { error } = await supabase.from(table).delete().eq("id", id);
  if (error) throw error;
}

export async function upsertParty(kind: PartyKind, id: string | null, payload: Omit<Party, "id" | "created_at">) {
  const { error } = id
    ? await supabase.from(kind).update(payload).eq("id", id)
    : await supabase.from(kind).insert(payload);
  if (error) throw error;
}

export async function savePayment(p: Omit<Payment, "id" | "created_at">) {
  const { error } = await supabase.from("payments").insert(p);
  if (error) throw error;
}

export async function saveExpense(e: Omit<Expense, "id" | "created_at">) {
  const { error } = await supabase.from("expenses").insert(e);
  if (error) throw error;
}

export async function updateSalePrices(prices: Record<string, number>) {
  let failed = 0;
  for (const [id, price] of Object.entries(prices)) {
    const { error } = await supabase.from("products").update({ sale_price: price }).eq("id", id);
    if (error) failed++;
  }
  return failed;
}

/** After any change, refresh every list so totals and balances stay in step. */
export function refreshAll(qc: QueryClient) {
  return qc.invalidateQueries();
}
