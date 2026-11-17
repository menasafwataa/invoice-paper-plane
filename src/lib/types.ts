export type InvoiceType = "cash_sale" | "credit_sale" | "purchase" | "sale_return" | "purchase_return";
export type PartyType = "customer" | "supplier";
export type PartyKind = "customers" | "suppliers";

export interface Product {
  id: string;
  name: string;
  code: string | null;
  unit: string;
  cost_price: number;
  sale_price: number;
  qty: number;
  min_qty: number;
  created_at: string;
}

export interface Party {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  opening_balance: number;
  created_at: string;
}

export interface InvoiceItem {
  id?: string;
  invoice_id?: string;
  product_id: string | null;
  product_name: string;
  unit: string;
  qty: number;
  price: number;
  total: number;
}

export interface Invoice {
  id: string;
  number: string | null;
  invoice_type: InvoiceType;
  party_id: string | null;
  party_name: string | null;
  party_phone: string | null;
  subtotal: number;
  discount: number;
  total: number;
  paid_amount: number;
  notes: string | null;
  stock_applied: boolean;
  created_at: string;
  invoice_items?: InvoiceItem[];
}

export interface Payment {
  id: string;
  party_type: PartyType;
  party_id: string | null;
  party_name: string | null;
  amount: number;
  notes: string | null;
  created_at: string;
}

export interface Expense {
  id: string;
  description: string;
  category: string;
  amount: number;
  created_at: string;
}

export interface AppSettings {
  user_id: string;
  store_name: string;
  phone: string | null;
  address: string | null;
  currency: string;
  whatsapp_country_code: string;
  pricing_mode: "global" | "party";
  app_pin_hash: string | null;
  invoice_footer: string | null;
  rep_name: string | null;
  rep_phone: string | null;
}

export const INVOICE_TYPE_LABELS: Record<InvoiceType, string> = {
  cash_sale: "فاتورة نقدي",
  credit_sale: "فاتورة آجل",
  purchase: "فاتورة شراء",
  sale_return: "مرتجع بيع",
  purchase_return: "مرتجع شراء",
};

export const isPurchaseSide = (t: InvoiceType) => t === "purchase" || t === "purchase_return";
export const isSaleType = (t: InvoiceType) => t === "cash_sale" || t === "credit_sale";
