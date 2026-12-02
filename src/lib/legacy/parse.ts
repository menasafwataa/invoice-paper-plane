import initSqlJs from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import type { NormalizedImport, ImportedInvoice, ImportedVoucher } from "./model";

export interface Detection {
  format: "legacy-room" | "unknown";
  label: string;
}

const SQLITE_MAGIC = "SQLite format 3";

/**
 * Detects the backup format from its bytes. The first supported format is the
 * Android Room/SQLite sales program (Item / Merchant / Bill / BillItem tables).
 */
export async function detectFormat(buf: ArrayBuffer): Promise<Detection> {
  const head = new TextDecoder().decode(buf.slice(0, 15));
  if (head !== SQLITE_MAGIC) return { format: "unknown", label: "صيغة غير معروفة" };
  const db = await openDb(buf);
  try {
    const tables = new Set<string>();
    const res = db.exec("SELECT name FROM sqlite_master WHERE type='table'");
    for (const row of res[0]?.values ?? []) tables.add(String(row[0]));
    if (tables.has("Item") && tables.has("Merchant") && tables.has("Bill") && tables.has("BillItem")) {
      return { format: "legacy-room", label: "برنامج المبيعات (نسخة أندرويد)" };
    }
    return { format: "unknown", label: "قاعدة بيانات SQLite لكن جداولها غير معروفة" };
  } finally {
    db.close();
  }
}

async function openDb(buf: ArrayBuffer) {
  // In the browser Vite serves the wasm asset at wasmUrl; under vitest (node)
  // the same URL is a project-relative path on disk.
  const locateFile = () => {
    const nodeCwd = (globalThis as { process?: { versions?: { node?: string }; cwd(): string } }).process;
    if (nodeCwd?.versions?.node && wasmUrl.startsWith("/")) return nodeCwd.cwd() + wasmUrl;
    return wasmUrl;
  };
  const SQL = await initSqlJs({ locateFile });
  return new SQL.Database(new Uint8Array(buf));
}

interface BillRemarks {
  billType?: number;
  discount?: number;
  discountPercentage?: number;
  tax?: number;
  notes?: string | null;
}

function parseRemarks(raw: unknown): BillRemarks {
  if (typeof raw !== "string" || !raw.trim().startsWith("{")) return {};
  try {
    return JSON.parse(raw) as BillRemarks;
  } catch {
    return {};
  }
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Merchant rows that are not real parties: app counters and malformed rows. */
function junkReason(guid: string, name: string, type: string): string | null {
  if (guid === "BILL_COUNTER" || guid === "RETURN_COUNTER") return "صف عدّاد داخلي في البرنامج القديم";
  if (!name.trim()) return "صف بدون اسم";
  if (type !== "C" && type !== "S") return "نوع الطرف غير صالح";
  return null;
}

/** Parses the legacy Room backup into the normalized import shape. */
export async function parseLegacyRoom(buf: ArrayBuffer): Promise<NormalizedImport> {
  const db = await openDb(buf);
  try {
    const skipped: { ref: string; reason: string }[] = [];
    const warnings: string[] = [];

    const items: NormalizedImport["items"] = [];
    for (const row of db.exec("SELECT guid, item_name FROM Item")[0]?.values ?? []) {
      const name = String(row[1] ?? "").trim();
      if (!name) {
        skipped.push({ ref: String(row[0]), reason: "صنف بدون اسم" });
        continue;
      }
      items.push({ ref: String(row[0]), name });
    }

    const parties: NormalizedImport["parties"] = [];
    const balanceByRef = new Map<string, number>();
    for (const row of db.exec("SELECT guid, merchant_name, merchant_type, due_amount FROM Merchant")[0]?.values ?? []) {
      const guid = String(row[0]);
      const name = String(row[1] ?? "").trim();
      const type = String(row[2] ?? "");
      const due = Number(row[3]) || 0;
      const junk = junkReason(guid, name, type);
      if (junk) {
        skipped.push({ ref: guid, reason: `${junk}${due ? ` (رصيده ${round(due)} ج لا يدخل في المطابقة)` : ""}` });
        continue;
      }
      parties.push({ ref: guid, name, kind: type === "S" ? "supplier" : "customer", balance: round(due) });
      balanceByRef.set(guid, round(due));
    }

    const invoices: ImportedInvoice[] = [];
    const vouchers: ImportedVoucher[] = [];
    const billRows = db.exec("SELECT guid, merchant_ref, merchant_name, merchant_type, bill_date, bill_total, paid_amount, bill_remarks FROM Bill")[0]?.values ?? [];
    for (const row of billRows) {
      const guid = String(row[0]);
      const merchantRef = String(row[1] ?? "");
      const merchantName = String(row[2] ?? "").trim() || null;
      const colType = String(row[3] ?? "");
      const dateMs = Number(row[4]) || 0;
      const total = Number(row[5]) || 0;
      const paid = Number(row[6]) || 0;
      const remarks = parseRemarks(row[7]);
      const billType = remarks.billType ?? Number(colType);
      const discount = Number(remarks.discount) || 0;
      const notes = typeof remarks.notes === "string" && remarks.notes.trim() ? remarks.notes.trim() : null;

      if (!balanceByRef.has(merchantRef)) {
        skipped.push({ ref: guid, reason: "فاتورة لطرف غير موجود" });
        continue;
      }
      if (billType === 0 || billType === 1) {
        invoices.push({
          ref: guid,
          kind: billType === 0 ? "cash" : "credit",
          partyRef: merchantRef,
          partyName: merchantName,
          dateMs,
          subtotal: round(total),
          discount: round(discount),
          paid: round(paid),
          notes,
        });
      } else if (billType === 3 || billType === 4) {
        vouchers.push({
          ref: guid,
          partyRef: merchantRef,
          partyName: merchantName,
          dateMs,
          amount: billType === 3 ? round(paid) : -round(paid),
          notes,
        });
      } else {
        skipped.push({ ref: guid, reason: `نوع فاتورة غير معروف (${colType})` });
      }
    }

    const lines: NormalizedImport["lines"] = [];
    for (const row of db.exec("SELECT item_guid, bill_guid, item_name, item_quantity, item_price, item_total FROM BillItem")[0]?.values ?? []) {
      lines.push({
        ref: String(row[0]),
        invoiceRef: String(row[1]),
        itemName: String(row[2] ?? "").trim(),
        qty: Number(row[3]) || 0,
        price: Number(row[4]) || 0,
        total: Number(row[5]) || 0,
      });
    }

    if (invoices.length === 0) warnings.push("الملف لا يحتوي على فواتير بيع");
    return { formatLabel: "برنامج المبيعات (نسخة أندرويد)", items, parties, invoices, lines, vouchers, skipped, warnings };
  } finally {
    db.close();
  }
}

/** Entry point: detect and parse, or throw a friendly error. */
export async function parseBackup(buf: ArrayBuffer): Promise<NormalizedImport> {
  const det = await detectFormat(buf);
  if (det.format === "legacy-room") return parseLegacyRoom(buf);
  throw new Error(`الصيغة دي مش مدعومة لسه: ${det.label}. ابعتهالنا ونضيف دعمها.`);
}
