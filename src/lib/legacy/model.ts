/** Normalized data a format adapter produces from any external backup file. */

export interface ImportedItem {
  /** Stable id in the source system (guid, code, or row number as text). */
  ref: string;
  name: string;
}

export interface ImportedParty {
  ref: string;
  name: string;
  kind: "customer" | "supplier";
  /** Current open balance in the source (customer owes us / we owe supplier). */
  balance: number;
}

export interface ImportedInvoiceLine {
  ref: string;
  invoiceRef: string;
  itemName: string;
  qty: number;
  price: number;
  total: number;
}

export interface ImportedInvoice {
  ref: string;
  /** "cash" fully settled at the counter, "credit" partly/unpaid. */
  kind: "cash" | "credit";
  partyRef: string | null;
  partyName: string | null;
  dateMs: number;
  /** Sum of line totals before the invoice-level discount. */
  subtotal: number;
  discount: number;
  /** What the party handed over with this invoice; may exceed subtotal - discount (overpay settles old debt). */
  paid: number;
  notes: string | null;
}

/** A standalone money movement not tied to one invoice. */
export interface ImportedVoucher {
  ref: string;
  partyRef: string | null;
  partyName: string | null;
  dateMs: number;
  /** Positive = collected from the party (قبض), negative = paid out to them (صرف). */
  amount: number;
  notes: string | null;
}

export interface NormalizedImport {
  /** Human label of the detected source format, shown in the dry-run. */
  formatLabel: string;
  items: ImportedItem[];
  parties: ImportedParty[];
  invoices: ImportedInvoice[];
  lines: ImportedInvoiceLine[];
  vouchers: ImportedVoucher[];
  /** Source rows intentionally skipped (counters, empty rows...), shown in the dry-run. */
  skipped: { ref: string; reason: string }[];
  warnings: string[];
}

/**
 * تاريخ الفاتورة/السند: **ثواني ولا ميلي؟**
 *
 * البرنامج القديم بيخزن الميلي، بس لو أي نسخة خزنت ثواني (١٧٣٥٦٨٩٦٠٠) القيمة كانت بتتقري
 * ميلي ← **١٩٧٠-٠١-٢١**، ولو حصل ده كل الفواتير تروح ١٩٧٠ والتقارير تبقى بلا معنى
 * (١٨ ديسمبر ٢٠٢٦). أقل من ١٠^١١ (سنة ١٩٧٣ بالميلي) يبقى ثواني.
 */
export function normalizeDateMs(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n < 1e11 ? n * 1000 : n);
}
