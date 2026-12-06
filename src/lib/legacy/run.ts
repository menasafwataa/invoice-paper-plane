import { supabase } from "@/integrations/supabase/client";
import type { ImportPlan } from "./plan";

const fromAny = (table: string) => (supabase.from as unknown as (t: string) => any)(table);
const callRpc = (fn: string, args: Record<string, unknown>) =>
  (supabase.rpc.bind(supabase) as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>)(fn, args);

/** Where each planned batch goes in the staging table. */
type Target = "products" | "customers" | "suppliers" | "invoices" | "invoice_items" | "payments" | "zero_customers" | "zero_suppliers";

export interface RunProgress {
  stage: "upload" | "commit" | "done";
  done: number;
  total: number;
  /** Which list is going up right now, so the screen can name it instead of only counting. */
  target?: Target;
}

interface RunState {
  batchId: string;
  /** fingerprints the file, so a different file never resumes onto the old staged rows */
  fingerprint: string;
  /** rows already uploaded per target */
  uploaded: Partial<Record<Target, number>>;
}

const STORAGE_VERSION = 2;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function fingerprintOf(plan: ImportPlan): string {
  const s = plan.stats;
  return [s.invoices, s.lines, s.partiesNew, s.salesTotal, s.dateFrom ?? "", s.dateTo ?? ""].join("|");
}

function newBatchId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  // Phones without crypto.randomUUID (old WebViews) still need a batch id.
  const hex = "0123456789abcdef";
  let out = "";
  for (let i = 0; i < 32; i++) out += hex[Math.floor(Math.random() * 16)];
  return `${out.slice(0, 8)}-${out.slice(8, 12)}-4${out.slice(13, 16)}-8${out.slice(17, 20)}-${out.slice(20, 32)}`;
}

/** PostgREST error -> one line with everything needed to diagnose from a screenshot. */
function describeError(where: string, err: unknown): Error {
  const e = err as { code?: string; message?: string; details?: string; hint?: string };
  const parts = [
    where,
    e?.code ? `كود ${e.code}` : null,
    e?.message ?? String(err),
    e?.details ? `تفاصيل: ${e.details}` : null,
    e?.hint ? `تلميح: ${e.hint}` : null,
  ].filter(Boolean);
  return new Error(parts.join(" — "));
}

/**
 * Whether sending the same chunk again could work.
 *
 * A request that never got an answer, a 5xx, a 429 and a dropped connection are all worth another
 * try. A refusal — bad data, a constraint, no permission, a bad token — gives the same answer every
 * time and retrying it only keeps him waiting.
 */
export function isRetryable(error: unknown): boolean {
  const e = error as { code?: string | number; status?: number; message?: string; name?: string } | null;
  const code = String(e?.code ?? "");
  // 08* connection exception, 53* insufficient resources, 57P* shutdown, 57014 statement timeout
  if (/^(08|53|57P|57014)/.test(code)) return true;
  // 22* data exception, 23* integrity, 42* syntax/permission: the same body fails the same way
  if (/^(22|23|42)/.test(code)) return false;
  const status = Number(e?.status ?? 0);
  if (status === 429 || status >= 500) return true;
  if (status >= 400) return false;
  const msg = String(e?.message ?? "");
  if (/failed to fetch|networkerror|network error|load failed|timeout|timed out|econn|enotfound|socket|offline/i.test(msg)) return true;
  return e?.name === "TypeError";
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const UPLOAD_ATTEMPTS = 4;

/** One chunk into the staging table, retried a few times with a growing pause between tries. */
async function upsertChunk(row: Record<string, unknown>): Promise<void> {
  let last: unknown = null;
  for (let attempt = 1; attempt <= UPLOAD_ATTEMPTS; attempt++) {
    try {
      const { error } = await fromAny("import_staging").upsert([row], { onConflict: "batch_id,target,seq" });
      if (!error) return;
      last = error;
    } catch (e) {
      // A dropped connection rejects instead of answering with an error; both mean "send it again".
      last = e;
    }
    if (attempt === UPLOAD_ATTEMPTS || !isRetryable(last)) break;
    await sleep(Math.min(1000 * 2 ** (attempt - 1), 8000));
  }
  throw describeError("رفع البيانات", last);
}

function readState(storageKey: string, fingerprint: string): RunState {  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? "null") as (RunState & { v?: number }) | null;
    if (raw && raw.v === STORAGE_VERSION && raw.batchId && raw.fingerprint === fingerprint) {
      return { batchId: raw.batchId, fingerprint, uploaded: raw.uploaded ?? {} };
    }
  } catch {
    // fall through to a fresh batch
  }
  return { batchId: newBatchId(), fingerprint, uploaded: {} };
}

function saveState(storageKey: string, state: RunState) {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ v: STORAGE_VERSION, ...state }));
  } catch {
    // no device storage: the run still works, it just cannot resume
  }
}

/**
 * Runs an approved plan: every row goes into the staging table in small batches (resumable, and
 * invisible to the app), then ONE call writes all of it in a single transaction.
 * Nothing is visible in the app until that last call; if it fails, nothing changed at all.
 * Ids are deterministic, so a re-run inserts only what is missing and never duplicates.
 */
export async function runImport(
  plan: ImportPlan,
  companyId: string,
  storageKey: string,
  onProgress: (p: RunProgress) => void,
): Promise<void> {
  // Silence the large-invoice / high-discount notifications for the duration of the import, then
  // restore the owner's thresholds.
  let restore: { notify_invoice_over: number | null; notify_discount_pct: number | null } | null = null;
  try {
    const { data } = await fromAny("companies").select("notify_invoice_over, notify_discount_pct").eq("id", companyId).maybeSingle();
    if (data) {
      restore = {
        notify_invoice_over: (data as any).notify_invoice_over ?? null,
        notify_discount_pct: (data as any).notify_discount_pct ?? null,
      };
      try {
        if (Number((data as any).notify_invoice_over) > 0) {
          localStorage.setItem(`notify-backup:${companyId}`, JSON.stringify({ notify_invoice_over: Number((data as any).notify_invoice_over), notify_discount_pct: Number((data as any).notify_discount_pct ?? 3) }));
        }
      } catch {
        // no device storage: the finally below still restores the row
      }
      await fromAny("companies").update({ notify_invoice_over: 0, notify_discount_pct: 0 }).eq("id", companyId);
    }
  } catch {
    restore = null; // best effort; import still works
  }
  try {
    const saved = JSON.parse(localStorage.getItem(`notify-backup:${companyId}`) ?? "null") as { notify_invoice_over?: number | null; notify_discount_pct?: number | null } | null;
    if (saved && Number(saved.notify_invoice_over) > 0 && !(Number(restore?.notify_invoice_over ?? 0) > 0)) {
      restore = { notify_invoice_over: Number(saved.notify_invoice_over), notify_discount_pct: Number(saved.notify_discount_pct ?? 3) };
    }
  } catch {
    // nothing saved on the device
  }

  const state = readState(storageKey, fingerprintOf(plan));

  const rowsByTarget: Record<Target, unknown[]> = {
    products: plan.products,
    customers: plan.customers,
    suppliers: plan.suppliers,
    invoices: plan.invoices,
    invoice_items: plan.items,
    payments: plan.payments,
    zero_customers: plan.zeroCustomers.map((id) => ({ id })),
    zero_suppliers: plan.zeroSuppliers.map((id) => ({ id })),
  };
  // The staging rows carry no ids of their own beyond the (batch, target, seq) key, so a chunk that
  // was interrupted is simply sent again.
  //
  // Small on purpose. The upload runs over a phone connection: one request per chunk, no parallel
  // requests, and a request that dies takes the whole run with it unless it is small enough to send
  // again cheaply. A line is ~200 bytes, so 300 lines is ~60 KB — a size that survives a dropped
  // bar of signal, where the old 1500-line chunk (~300 KB) did not.
  const chunkSize: Record<Target, number> = {
    products: 200,
    customers: 200,
    suppliers: 200,
    invoices: 200,
    invoice_items: 300,
    payments: 300,
    zero_customers: 500,
    zero_suppliers: 500,
  };
  const TARGETS: Target[] = ["zero_customers", "zero_suppliers", "products", "customers", "suppliers", "invoices", "invoice_items", "payments"];

  const totalRows = TARGETS.reduce((n, t) => n + rowsByTarget[t].length, 0);
  let uploadedRows = 0;

  try {
    for (const target of TARGETS) {
      const rows = rowsByTarget[target];
      const already = state.uploaded[target] ?? 0;
      uploadedRows += Math.min(already, rows.length);
      const batches = chunk(rows, chunkSize[target]);
      const startBatch = Math.floor(already / chunkSize[target]);
      for (let b = startBatch; b < batches.length; b++) {
        const batch = batches[b]!;
        try {
          await upsertChunk({
            batch_id: state.batchId,
            company_id: companyId,
            target,
            seq: b,
            payload: batch,
          });
        } catch (e) {
          // Say how far it got: the next attempt continues from here, it does not start over.
          const done = Math.min(uploadedRows, totalRows);
          throw new Error(
            `${(e as Error)?.message ?? String(e)} — اترفع ${done} من ${totalRows} صف. اضغط استيراد تاني على نفس الملف وهيكمل من نفس المكان.`,
          );
        }
        uploadedRows += batch.length;
        state.uploaded[target] = Math.min((b + 1) * chunkSize[target], rows.length);
        saveState(storageKey, state);
        onProgress({ stage: "upload", done: Math.min(uploadedRows, totalRows), total: totalRows, target });
      }
    }

    onProgress({ stage: "commit", done: 0, total: 1 });
    const { data, error } = await callRpc("commit_legacy_import", { p_batch: state.batchId });
    if (error) throw describeError("تثبيت الاستيراد", error);
    const counts = (data ?? {}) as Record<string, number>;
    // The commit reports what the company holds now: a re-run that inserted nothing is fine, but a
    // commit that left fewer invoices than the plan promised means the write did not land.
    if (plan.invoices.length > 0 && Number(counts['company_invoices'] ?? 0) < plan.invoices.length) {
      throw new Error(
        `التثبيت مرجعش بعدد الفواتير المتوقع (${Number(counts['company_invoices'] ?? 0)} من ${plan.invoices.length}). البيانات زي ما هي — جرّب تاني.`,
      );
    }

    try {
      localStorage.removeItem(storageKey);
    } catch {
      // nothing to clear
    }
    onProgress({ stage: "done", done: 1, total: 1 });
  } finally {
    if (restore) {
      try {
        await fromAny("companies").update(restore).eq("id", companyId);
        try { localStorage.removeItem(`notify-backup:${companyId}`); } catch { /* nothing saved */ }
      } catch {
        // leave thresholds; the owner can re-set them from the notifications screen
      }
    }
  }
}

/** Drops the staged rows of an abandoned import (nothing was ever written to the app). */
export async function discardImport(storageKey: string): Promise<void> {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? "null") as { batchId?: string } | null;
    if (raw?.batchId) await callRpc("discard_legacy_import", { p_batch: raw.batchId });
  } finally {
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // nothing to clear
    }
  }
}
