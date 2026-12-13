import initSqlJs from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { unzipSync } from "fflate";
import type { NormalizedImport, ImportedInvoice, ImportedVoucher } from "./model";

export interface Detection {
  format: "legacy-room" | "unknown";
  label: string;
}

const SQLITE_MAGIC = "SQLite format 3";
const magicBytes = new TextEncoder().encode(SQLITE_MAGIC);

/** Offset of the SQLite header within the first 4KB, or -1. */
function findSqliteMagic(bytes: Uint8Array): number {
  const end = Math.min(bytes.length - magicBytes.length, 4096);
  outer: for (let i = 0; i <= end; i++) {
    for (let j = 0; j < magicBytes.length; j++) {
      if (bytes[i + j] !== magicBytes[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/** Short safe fingerprint of what the file actually starts with, for diagnostics. */
function headFingerprint(bytes: Uint8Array): string {
  const hex = Array.from(bytes.slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join(" ");
  const ascii = Array.from(bytes.slice(0, 24), (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("");
  return `${ascii} [${hex}]`;
}

/**
 * Unpacks the picked file to the raw SQLite bytes when possible:
 * passes plain databases through, unzips zip containers, and slices off any
 * export prefix before the SQLite header. Returns null when nothing usable.
 */
export function unpackToSqlite(buf: ArrayBuffer): Uint8Array | null {
  let bytes = new Uint8Array(buf);
  if (bytes.length === 0) return null;
  // Zip container (some export flows wrap the .db in a zip).
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    try {
      const entries = unzipSync(bytes);
      for (const name of Object.keys(entries)) {
        const inner = entries[name]!;
        if (findSqliteMagic(inner) === 0) return inner;
      }
      // Fall through: maybe an entry has a prefix.
      for (const name of Object.keys(entries)) {
        const inner = entries[name]!;
        const k = findSqliteMagic(inner);
        if (k > 0) return inner.slice(k);
      }
      return null;
    } catch {
      return null;
    }
  }
  const k = findSqliteMagic(bytes);
  if (k < 0) return null;
  return k === 0 ? bytes : bytes.slice(k);
}

async function openDb(bytes: Uint8Array) {
  // In the browser Vite serves the wasm asset at wasmUrl; under vitest (node)
  // the same URL is a project-relative path on disk.
  const locateFile = () => {
    const nodeCwd = (globalThis as { process?: { versions?: { node?: string }; cwd(): string } }).process;
    if (nodeCwd?.versions?.node && wasmUrl.startsWith("/")) return nodeCwd.cwd() + wasmUrl;
    return wasmUrl;
  };
  const SQL = await initSqlJs({ locateFile });
  return new SQL.Database(bytes);
}

/** Detects the backup format from its bytes (never from the file name). */
export async function detectFormat(buf: ArrayBuffer): Promise<Detection> {
  const bytes = unpackToSqlite(buf);
  if (!bytes) return { format: "unknown", label: "صيغة غير معروفة" };
  const db = await openDb(bytes);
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
export async function parseLegacyRoom(bytes: Uint8Array): Promise<NormalizedImport> {
  const db = await openDb(bytes);
  try {
    const skipped: { ref: string; reason: string }[] = [];
    const warnings: string[] = [];

    const items: NormalizedImport["items"] = [];
    // The quantity on hand and the prices live in columns whose names differ between versions of
    // the old program, so the file is asked which of them it has. An export without them imports
    // exactly as before: nothing here may make a readable backup unreadable.
    const itemColumns = new Set(
      (db.exec("PRAGMA table_info(Item)")[0]?.values ?? []).map((r) => String(r[1] ?? "").toLowerCase()),
    );
    const pick = (...names: string[]) => names.find((n) => itemColumns.has(n)) ?? null;
    const qtyCol = pick("item_quantity", "quantity", "item_qty", "qty", "item_balance", "balance");
    const costCol = pick("item_cost", "cost_price", "item_purchase_price", "purchase_price", "item_cost_price");
    const priceCol = pick("item_price", "sale_price", "price");
    const extra = [qtyCol, costCol, priceCol].filter((c): c is string => !!c);
    const select = ["guid", "item_name", ...extra].join(", ");
    const qtyAt = qtyCol ? 2 + extra.indexOf(qtyCol) : -1;
    const costAt = costCol ? 2 + extra.indexOf(costCol) : -1;
    const priceAt = priceCol ? 2 + extra.indexOf(priceCol) : -1;
    const num = (row: unknown[], at: number) => (at >= 0 ? round(Number(row[at]) || 0) : undefined);
    for (const row of db.exec(`SELECT ${select} FROM Item`)[0]?.values ?? []) {
      const name = String(row[1] ?? "").trim();
      if (!name) {
        skipped.push({ ref: String(row[0]), reason: "صنف بدون اسم" });
        continue;
      }
      const qty = num(row, qtyAt);
      const cost = num(row, costAt);
      const price = num(row, priceAt);
      items.push({ ref: String(row[0]), name, ...(qty !== undefined ? { qty } : {}), ...(cost !== undefined ? { cost } : {}), ...(price !== undefined ? { price } : {}) });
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

/** Entry point: unpack, detect and parse, or throw a friendly diagnostic error. */
export async function parseBackup(buf: ArrayBuffer, fileName = ""): Promise<NormalizedImport> {
  if (buf.byteLength === 0) {
    throw new Error("الملف فاضي (0 بايت). نزّله من واتساب الأول وجرّب تاني.");
  }
  const bytes = unpackToSqlite(buf);
  if (!bytes) {
    const head = headFingerprint(new Uint8Array(buf));
    throw new Error(
      `الملف ${fileName ? `"${fileName}" ` : ""}مش قاعدة بيانات البرنامج القديم. بدايته: ${head}. ابعت صورة الرسالة دي لنا وهنضيف دعمه.`,
    );
  }
  const det = await detectFormat(buf);
  if (det.format === "legacy-room") return parseLegacyRoom(bytes);
  throw new Error(`الصيغة دي مش مدعومة لسه: ${det.label}. ابعتهالنا ونضيف دعمها.`);
}
