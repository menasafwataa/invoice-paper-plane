import { legacyUuid } from "./uuid";
import type { NormalizedImport, ImportedInvoice } from "./model";
import { round2 } from "../format";

/** Normalized Arabic name for matching (dedupe against existing rows). */
export function normalizeName(name: string): string {
  return name
    .trim()
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export interface ExistingData {
  /** normalized product name -> product id */
  products: Map<string, string>;
  /** normalized party name -> { id, kind } */
  parties: Map<string, { id: string; kind: "customer" | "supplier" }>;
}

export interface PlanContext {
  companyId: string;
  userId: string;
  existing: ExistingData;
}

export interface PlannedProduct {
  id: string;
  user_id: string;
  company_id: string;
  name: string;
  code: string | null;
  unit: string;
  cost_price: number;
  sale_price: number;
  qty: number;
  min_qty: number;
  unit2_name: null;
  unit2_factor: null;
  unit2_price: null;
}

export interface PlannedParty {
  id: string;
  user_id: string;
  company_id: string;
  name: string;
  phone: null;
  address: null;
  opening_balance: number;
}

export interface PlannedInvoiceRow {
  id: string;
  user_id: string;
  company_id: string;
  created_by: string;
  number: string;
  invoice_type: "cash_sale" | "credit_sale" | "purchase";
  party_id: string | null;
  party_name: string | null;
  party_phone: null;
  subtotal: number;
  discount: number;
  extra_charges: [];
  extra_total: number;
  total: number;
  paid_amount: number;
  notes: string | null;
  stock_applied: false;
  ref_invoice_id: null;
  warehouse_id: null;
  created_at: string;
}

export interface PlannedItemRow {
  id: string;
  user_id: string;
  company_id: string;
  created_by: string;
  invoice_id: string;
  product_id: string | null;
  product_name: string;
  unit: string;
  qty: number;
  price: number;
  total: number;
  discount: number;
  unit_factor: number;
  unit_cost: number;
  promo_id: null;
  promo_name: null;
  promo_kind: null;
  promo_discount: number;
  created_at: string;
}

export interface PlannedPaymentRow {
  id: string;
  user_id: string;
  company_id: string;
  created_by: string;
  party_type: "customer" | "supplier";
  party_id: string;
  party_name: string;
  amount: number;
  notes: string | null;
  created_at: string;
}

export interface ReconRow {
  name: string;
  kind: "customer" | "supplier";
  expected: number;
  computed: number;
  ok: boolean;
}

export interface ImportPlan {
  formatLabel: string;
  products: PlannedProduct[];
  customers: PlannedParty[];
  suppliers: PlannedParty[];
  invoices: PlannedInvoiceRow[];
  items: PlannedItemRow[];
  payments: PlannedPaymentRow[];
  recon: ReconRow[];
  warnings: string[];
  skipped: { ref: string; reason: string }[];
  stats: {
    productsNew: number;
    productsReused: number;
    partiesNew: number;
    partiesReused: number;
    invoices: number;
    cashInvoices: number;
    creditInvoices: number;
    lines: number;
    vouchers: number;
    overpayPayments: number;
    salesTotal: number;
    collectedTotal: number;
    paidOutTotal: number;
    dateFrom: string | null;
    dateTo: string | null;
  };
}

const RECON_TOLERANCE = 0.05;
const PREFIX = "ق-";

export function buildPlan(data: NormalizedImport, ctx: PlanContext): ImportPlan {
  const { companyId, userId, existing } = ctx;
  const warnings = [...data.warnings];

  // --- Parties: map every source party to an existing or new row.
  const partyIdByRef = new Map<string, { id: string; kind: "customer" | "supplier"; name: string }>();
  const customers: PlannedParty[] = [];
  const suppliers: PlannedParty[] = [];
  let partiesReused = 0;
  for (const p of data.parties) {
    const hit = existing.parties.get(normalizeName(p.name));
    if (hit) {
      partyIdByRef.set(p.ref, { id: hit.id, kind: hit.kind, name: p.name });
      partiesReused++;
      continue;
    }
    const row: PlannedParty = {
      id: legacyUuid(`party:${p.ref}`),
      user_id: userId,
      company_id: companyId,
      name: p.name,
      phone: null,
      address: null,
      opening_balance: 0,
    };
    (p.kind === "supplier" ? suppliers : customers).push(row);
    partyIdByRef.set(p.ref, { id: row.id, kind: p.kind, name: p.name });
  }

  // --- Latest sale price per item name (by invoice date).
  const dateByInvoiceRef = new Map<string, number>();
  for (const inv of data.invoices) dateByInvoiceRef.set(inv.ref, inv.dateMs);
  const latestPrice = new Map<string, { dateMs: number; price: number }>();
  for (const l of data.lines) {
    const d = dateByInvoiceRef.get(l.invoiceRef) ?? 0;
    const cur = latestPrice.get(l.itemName);
    if (!cur || d >= cur.dateMs) latestPrice.set(l.itemName, { dateMs: d, price: l.price });
  }

  // --- Products: source items plus any sold name missing from the item list.
  const productIdByName = new Map<string, string>();
  const products: PlannedProduct[] = [];
  let productsReused = 0;
  const seenNames = new Set<string>();
  const addProduct = (ref: string, name: string) => {
    const norm = normalizeName(name);
    if (seenNames.has(norm)) return;
    seenNames.add(norm);
    const hit = existing.products.get(norm);
    if (hit) {
      productIdByName.set(norm, hit);
      productsReused++;
      return;
    }
    const row: PlannedProduct = {
      id: legacyUuid(`product:${ref}`),
      user_id: userId,
      company_id: companyId,
      name,
      code: null,
      unit: "قطعة",
      cost_price: 0,
      sale_price: round2(latestPrice.get(name)?.price ?? 0),
      qty: 0,
      min_qty: 0,
      unit2_name: null,
      unit2_factor: null,
      unit2_price: null,
    };
    products.push(row);
    productIdByName.set(norm, row.id);
  };
  for (const it of data.items) addProduct(it.ref, it.name);
  for (const l of data.lines) addProduct(`sold:${l.itemName}`, l.itemName);

  // --- Invoices + lines + voucher payments, oldest first.
  const linesByInvoice = new Map<string, typeof data.lines>();
  for (const l of data.lines) {
    const arr = linesByInvoice.get(l.invoiceRef) ?? [];
    arr.push(l);
    linesByInvoice.set(l.invoiceRef, arr);
  }

  const invoices: PlannedInvoiceRow[] = [];
  const items: PlannedItemRow[] = [];
  const payments: PlannedPaymentRow[] = [];
  let overpayPayments = 0;
  let cashCount = 0;
  let salesTotal = 0;

  const sorted = [...data.invoices].sort((a, b) => a.dateMs - b.dateMs || a.ref.localeCompare(b.ref));
  let seq = 0;
  for (const inv of sorted) {
    seq++;
    const number = `${PREFIX}${String(seq).padStart(5, "0")}`;
    const party = inv.partyRef ? partyIdByRef.get(inv.partyRef) : null;
    const partyId = party?.id ?? null;
    const partyName = party?.name ?? inv.partyName ?? null;
    const net = round2(inv.subtotal - inv.discount);
    const paidOnInvoice = inv.kind === "cash" ? net : Math.min(Math.max(round2(inv.paid), 0), net);
    const id = legacyUuid(`invoice:${inv.ref}`);
    const createdAt = new Date(inv.dateMs).toISOString();
    invoices.push({
      id,
      user_id: userId,
      company_id: companyId,
      created_by: userId,
      number,
      // A bill belonging to a supplier is stock bought from them, not a sale: the app's supplier
      // balance and supplier aging only count purchase invoices, so mapping these to sales made
      // every supplier look settled (0 مستحقات) while the old app showed what was still owed.
      invoice_type: party?.kind === "supplier" ? "purchase" : inv.kind === "cash" ? "cash_sale" : "credit_sale",
      party_id: partyId,
      party_name: partyName,
      party_phone: null,
      subtotal: round2(inv.subtotal),
      discount: round2(inv.discount),
      extra_charges: [],
      extra_total: 0,
      total: net,
      paid_amount: paidOnInvoice,
      notes: inv.notes,
      stock_applied: false,
      ref_invoice_id: null,
      warehouse_id: null,
      created_at: createdAt,
    });
    if (inv.kind === "cash") cashCount++;
    salesTotal = round2(salesTotal + net);

    for (const l of linesByInvoice.get(inv.ref) ?? []) {
      items.push({
        id: legacyUuid(`line:${l.ref}`),
        user_id: userId,
        company_id: companyId,
        created_by: userId,
        invoice_id: id,
        product_id: productIdByName.get(normalizeName(l.itemName)) ?? null,
        product_name: l.itemName,
        unit: "قطعة",
        qty: l.qty,
        price: l.price,
        total: round2(l.total),
        discount: 0,
        unit_factor: 1,
        unit_cost: 0,
        promo_id: null,
        promo_name: null,
        promo_kind: null,
        promo_discount: 0,
        created_at: createdAt,
      });
    }

    // Overpay with the invoice: the excess settles old debt, saved as a payment.
    const over = round2(inv.paid - net);
    if (inv.kind === "credit" && over > RECON_TOLERANCE && partyId && party) {
      payments.push({
        id: legacyUuid(`overpay:${inv.ref}`),
        user_id: userId,
        company_id: companyId,
        created_by: userId,
        party_type: party.kind,
        party_id: partyId,
        party_name: party.name,
        amount: over,
        notes: `سداد زيادة مع فاتورة ${number}`,
        created_at: createdAt,
      });
      overpayPayments++;
    }
  }

  let collectedTotal = 0;
  let paidOutTotal = 0;
  for (const v of data.vouchers) {
    const party = v.partyRef ? partyIdByRef.get(v.partyRef) : null;
    if (!party) {
      warnings.push(`سند بدون طرف معروف اتخطى (${Math.abs(v.amount)} ج)`);
      continue;
    }
    payments.push({
      id: legacyUuid(`voucher:${v.ref}`),
      user_id: userId,
      company_id: companyId,
      created_by: userId,
      party_type: party.kind,
      party_id: party.id,
      party_name: party.name,
      amount: round2(v.amount),
      notes: v.notes,
      created_at: new Date(v.dateMs).toISOString(),
    });
    if (v.amount >= 0) collectedTotal = round2(collectedTotal + v.amount);
    else paidOutTotal = round2(paidOutTotal - v.amount);
  }

  // --- Balance reconciliation per party against the source balances.
  const computed = new Map<string, number>();
  for (const inv of sorted) {
    if (!inv.partyRef) continue;
    const net = round2(inv.subtotal - inv.discount);
    computed.set(inv.partyRef, round2((computed.get(inv.partyRef) ?? 0) + net - inv.paid));
  }
  for (const v of data.vouchers) {
    if (!v.partyRef) continue;
    computed.set(v.partyRef, round2((computed.get(v.partyRef) ?? 0) - v.amount));
  }
  const recon: ReconRow[] = data.parties.map((p) => {
    const c = round2(computed.get(p.ref) ?? 0);
    const expected = round2(p.balance);
    return { name: p.name, kind: p.kind, expected, computed: c, ok: Math.abs(c - expected) <= RECON_TOLERANCE };
  });
  const failed = recon.filter((r) => !r.ok);

  const dates = sorted.map((i) => i.dateMs).concat(data.vouchers.map((v) => v.dateMs)).filter(Boolean);
  return {
    formatLabel: data.formatLabel,
    products,
    customers,
    suppliers,
    invoices,
    items,
    payments,
    recon,
    warnings,
    skipped: data.skipped,
    stats: {
      productsNew: products.length,
      productsReused,
      partiesNew: customers.length + suppliers.length,
      partiesReused,
      invoices: invoices.length,
      cashInvoices: cashCount,
      creditInvoices: invoices.length - cashCount,
      lines: items.length,
      vouchers: payments.length - overpayPayments,
      overpayPayments,
      salesTotal,
      collectedTotal,
      paidOutTotal,
      dateFrom: dates.length ? new Date(Math.min(...dates)).toISOString() : null,
      dateTo: dates.length ? new Date(Math.max(...dates)).toISOString() : null,
    },
  };
}

/** Recon gate: import may run only when every party reconciles. */
export function reconPassed(plan: ImportPlan): boolean {
  return plan.recon.every((r) => r.ok) && plan.invoices.length + plan.payments.length > 0;
}

export type { ImportedInvoice };
