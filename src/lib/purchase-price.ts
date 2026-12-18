import type { Invoice } from "./types";

/**
 * What he last paid for an item.
 *
 * A purchase invoice used to open its lines on the item's own cost, so every delivery of the same
 * goods had to be re-priced by hand from the last bill. The last price on a purchase invoice for
 * this supplier is the price the item is coming in at now, and when this supplier has never sold it,
 * the last price from any supplier is still worth showing — named, so he can see whose price it is.
 */
export type PurchasePrice = {
  price: number;
  /** The supplier the price came from. */
  supplier: string;
  /** When that purchase invoice was dated. */
  at: string;
  /** False when the price came from another supplier. */
  sameSupplier: boolean;
};

/** The last purchase price per product for one supplier, with the day it was paid. Newest wins. */
export function lastSupplierPurchasePrices(
  supplierId: string | null | undefined,
  invoices: Invoice[],
  types: Array<Invoice["invoice_type"]> = ["purchase"],
): Map<string, { price: number; at: string }> {
  const map = new Map<string, { price: number; at: string }>();
  if (!supplierId) return map;
  const sorted = [...invoices]
    .filter((i) => i.party_id === supplierId && types.includes(i.invoice_type))
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  for (const inv of sorted)
    for (const it of inv.invoice_items ?? []) {
      if (!it.product_id) continue;
      const price = Number(it.price);
      if (!(price > 0)) continue; // a free line is not a price
      // **السعر لكل وحدة أساس**: المورد سلّم كراتين (١٢٠ للكرتونة، معامل ١٢)، والسطر الجديد كان
      // بياخد ١٢٠ للقطعة → التكلفة ×١٢ وربح كل بيعة بعدها غلط.
      const factor = Number(it.unit_factor) || 1;
      // **خصم السطر جزء من التكلفة**: شراء ١٠ × ١٠٠ بخصم ١٠٪ = ٩٠ للوحدة، والسعر المقترح كان
      // ١٠٠ — التكلفة أعلى من الحقيقة بـ١٠ لكل وحدة وربح كل بيعة أقل (١٨ ديسمبر ٢٠٢٦).
      const disc = Math.min(Math.max(Number(it.discount) || 0, 0), 100);
      map.set(it.product_id, { price: Math.round(((price * (1 - disc / 100)) / factor) * 10000) / 10000, at: inv.created_at });
    }
  return map;
}

/** A purchase line as the lookup returns it. */
export type PurchaseLine = {
  product_name: string;
  product_id: string | null;
  price: number;
  created_at: string;
  party_name: string | null;
  /** معامل الوحدة على السطر (١٢ للكرتونة) — السعر لازم يتقسم عليه قبل ما يبقى سعر وحدة أساس. */
  unit_factor?: number | null;
};

/** The newest purchase line for one product in a list already ordered newest first. */
export function newestPurchaseLine(
  lines: PurchaseLine[],
  productId: string | null,
  name: string,
): PurchaseLine | null {
  const wanted = name.trim().toLowerCase();
  for (const line of lines) {
    if (!(Number(line.price) > 0)) continue;
    if (productId && line.product_id === productId) return line;
    if (!productId && wanted && line.product_name.trim().toLowerCase() === wanted) return line;
  }
  return null;
}

/**
 * The last price seen for an item, kept on the device.
 *
 * The lookup is a network read, and a purchase invoice is written in a warehouse with no signal as
 * often as not. The last answer is kept per product so the second delivery of the same item is
 * priced with no connection at all.
 */
const KEY = "last-purchase-price-v1";

type Stored = Record<string, { price: number; supplier: string; at: string }>;

function readAll(): Stored {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Stored;
  } catch {
    return {};
  }
}

const sameName = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const x = String(a ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const y = String(b ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return !!x && x === y;
};

/**
 * `currentSupplier` is the supplier this purchase is being written for. The stored row keeps the
 * supplier's name, so the flag can be answered honestly here instead of always saying «another
 * supplier» - a price from the same supplier read as a foreign one on the screen he prices from.
 */
export function readStoredPurchasePrice(productId: string | null, currentSupplier?: string | null): PurchasePrice | null {
  if (!productId) return null;
  const row = readAll()[productId];
  if (!row || typeof row.price !== "number" || !(row.price > 0)) return null;
  return {
    price: row.price,
    supplier: String(row.supplier ?? ""),
    at: String(row.at ?? ""),
    sameSupplier: sameName(row.supplier, currentSupplier),
  };
}

/**
 * Every price kept on the device, read once for a screen. Reading the store per line would parse the
 * whole map for every row on every render.
 */
export function allStoredPurchasePrices(currentSupplier?: string | null): Record<string, PurchasePrice> {
  const out: Record<string, PurchasePrice> = {};
  for (const [id, row] of Object.entries(readAll())) {
    if (typeof row?.price !== "number" || !(row.price > 0)) continue;
    out[id] = {
      price: row.price,
      supplier: String(row.supplier ?? ""),
      at: String(row.at ?? ""),
      sameSupplier: sameName(row.supplier, currentSupplier),
    };
  }
  return out;
}

export function writeStoredPurchasePrice(productId: string | null, price: PurchasePrice): void {
  if (!productId || !(price.price > 0)) return;
  try {
    const all = readAll();
    all[productId] = { price: price.price, supplier: price.supplier, at: price.at };
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage full or private mode: the hint is a convenience, never a reason to fail a save */
  }
}
