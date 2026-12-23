import { supabase } from "@/integrations/supabase/client";
import { importReason } from "@/lib/db-reason";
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
}

/** What an import finished with: the rows the database would not take, said out loud. */
export interface ImportOutcome {
  /** Rows the server refused, per table, in the import's own words. */
  skipped: Record<string, number>;
  /** The line the screen shows, or null when everything went in. */
  skippedNote: string | null;
}

interface RunState {
  batchId: string;
  /** fingerprints the file, so a different file never resumes onto the old staged rows */
  fingerprint: string;
  /** rows already uploaded per target */
  uploaded: Partial<Record<Target, number>>;
  /** staging chunks already written into the company's tables, per target (the next one to send is this number) */
  committed: Partial<Record<Target, number>>;
}

const STORAGE_VERSION = 2;

const LABELS: Record<Target, string> = {
  products: "أصناف",
  customers: "عملاء",
  suppliers: "موردين",
  invoices: "فواتير",
  invoice_items: "بنود",
  payments: "سندات",
  zero_customers: "تصفير عملاء",
  zero_suppliers: "تصفير موردين",
};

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

/**
 * سبب فشل خطوة استيراد، بالعربي وبلا تفاصيل SQL.
 *
 * السطر كان بيطلع «رفع البيانات — كود 42703 — column "x" does not exist — تفاصيل: … — تلميح: …»:
 * عربي وإنجليزي مخلوطين، واسم عمود داخلي في وش المستخدم (٢٣ ديسمبر ٢٠٢٦). الكود والتفاصيل
 * والتلميح بيتكتبوا في الكونسول للمراجعة، والشاشة بتقول السبب وخطوته.
 */
function describeError(where: string, err: unknown): Error {
  const e = err as { code?: string; message?: string; details?: string; hint?: string };
  const raw = [
    e?.code ? `code ${e.code}` : "",
    e?.message ?? String(err),
    e?.details ? `details: ${e.details}` : "",
    e?.hint ? `hint: ${e.hint}` : "",
  ].filter(Boolean).join(" | ");
  console.warn(`[legacy:${where}]`, raw);
  return new Error(`${where} — ${importReason(String(e?.message ?? err))}`);
}

/** Like describeError, but names the cause the user can act on when the new SQL file was never run. */
function commitError(where: string, err: unknown): Error {
  const e = err as { code?: string; message?: string };
  if (e?.code === "PGRST202" || e?.code === "42883" || /could not find the function|does not exist/i.test(e?.message ?? "")) {
    // اسم الدالة والملف في الكونسول بس: صاحب المحل مش هيفتح محرر SQL.
    console.warn("[legacy] commit_legacy_chunk", e?.code, e?.message);
    return new Error("الاستيراد لسه مش جاهز — كلّم الدعم.");
  }
  // **رسالة القاعدة الإنجليزية ما توصلش للمستخدم**: تصادم أرقام الفواتير كان بيطلع
  // `duplicate key value violates unique constraint "invoices_company_number"` بالإنجليزي
  // (١٨ ديسمبر ٢٠٢٦). بقى يتقال بالعربي مع الخطوة اللي يعملها.
  if (e?.code === "23505" || /duplicate key value/i.test(e?.message ?? "")) {
    return new Error(
      "فيه أرقام فواتير في الحساب بنفس أرقام الاستيراد (ق-...). الاستيراد ما كتبش حاجة في الدفعة دي. امسح فواتير الاستيراد السابقة أو ابدأ من نسخة نضيفة، وبعدها جرّب تاني.",
    );
  }
  return describeError(where, err);
}

/** Whether a saved position for this very file exists on the device (a resume, not a first run). */
function hasSavedState(storageKey: string, fingerprint: string): boolean {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? "null") as (RunState & { v?: number }) | null;
    return !!(raw && raw.v === STORAGE_VERSION && raw.batchId && raw.fingerprint === fingerprint);
  } catch {
    return false;
  }
}

function readState(storageKey: string, fingerprint: string): RunState {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? "null") as (RunState & { v?: number }) | null;
    if (raw && raw.v === STORAGE_VERSION && raw.batchId && raw.fingerprint === fingerprint) {
      return { batchId: raw.batchId, fingerprint, uploaded: raw.uploaded ?? {}, committed: raw.committed ?? {} };
    }
  } catch {
    // fall through to a fresh batch
  }
  return { batchId: newBatchId(), fingerprint, uploaded: {}, committed: {} };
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
): Promise<ImportOutcome> {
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

  // Imported rows get ids that belong to this company. An import already in the company (its
  // invoices carry the import's numbers) written again with other ids would double every voucher,
  // so a first run over one is refused here, in plain words, before anything is uploaded.
  if (plan.invoices.length > 0 && !hasSavedState(storageKey, fingerprintOf(plan))) {
    try {
      const { count } = await fromAny("invoices").select("id", { count: "exact", head: true }).eq("company_id", companyId).like("number", "ق-%");
      if (Number(count ?? 0) > 0) {
        throw new Error(
          `في الحساب ${Number(count)} فاتورة من استيراد سابق (أرقامها ق-...). استيراد تاني فوقها هيكرر السندات. امسح بيانات الاستيراد السابق الأول، أو كمّل من نفس الجهاز اللي بدأ.`,
        );
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("في الحساب")) throw e;
      // the check itself could not run: the import goes on, the count at the end still checks it
    }
  }

  // **التصفير بعد الحارس، مش قبله** (١٩ ديسمبر ٢٠٢٦). كان فوق، والحارس بيرمي قبل الـ`try/finally`
  // اللي بيرجّع القيم — فاستيراد **مرفوض** («في الحساب فاتورة استيراد سابق») كان بيسيب
  // `notify_invoice_over` و`notify_discount_pct` **صفر على صف الشركة**، والمالك ما بيعرفش إن تنبيهات
  // الفاتورة الكبيرة والخصم الكبير اتقفلت. عملية اترفضت «من غير ما تكتب حاجة» ما ينفعش تسيب كتابة.
  // دلوقتي: قراءة القيم ← الحارس (لو رمى، مفيش أي كتابة) ← تصفير ← `try/finally` بيرجّعها.
  if (restore) {
    try {
      await fromAny("companies").update({ notify_invoice_over: 0, notify_discount_pct: 0 }).eq("id", companyId);
    } catch {
      // couldn't silence them: the import still runs, and nothing needs restoring
      restore = null;
    }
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
  const chunkSize: Record<Target, number> = {
    products: 400,
    customers: 400,
    suppliers: 400,
    invoices: 400,
    invoice_items: 1500,
    payments: 800,
    zero_customers: 500,
    zero_suppliers: 500,
  };
  // **التصفير آخر حاجة** (١٩ ديسمبر ٢٠٢٦). كان في الأول، وكل دفعة بتتثبت لوحدها: فلو أي دفعة
  // بعديه فشلت (نت قطع، ٥٢٢، رقم مكرر، الشاشة اتقفلت) أو المستخدم لغى الاستيراد، كانت أرصدة
  // العملاء والموردين **صفر في القاعدة** والسجل اللي يعوّضها ماوصلش — والشاشة تقول «ما اتمسحش حاجة».
  // مفيش اعتماد عليه قبل الفواتير: التصفير تحديث على صف العميل، والاستكمال بيبعته تاني بأمان.
  const TARGETS: Target[] = ["products", "customers", "suppliers", "invoices", "invoice_items", "payments", "zero_customers", "zero_suppliers"];

  const totalRows = TARGETS.reduce((n, t) => n + rowsByTarget[t].length, 0);
  let uploadedRows = 0;
  // What the database wrote against what the chunk held. A row it skipped (already there under the
  // same id, or the same number) is named at the end by table, not discovered as a short count.
  const skippedBy: Partial<Record<Target, number>> = {};

  try {
    for (const target of TARGETS) {
      const rows = rowsByTarget[target];
      const already = state.uploaded[target] ?? 0;
      uploadedRows += Math.min(already, rows.length);
      const batches = chunk(rows, chunkSize[target]);
      // `already` counts rows of chunks that were fully sent, so the next chunk is the one after them.
      // (Rounding down used to send the last, shorter chunk of a finished target again.)
      const startBatch = Math.ceil(already / chunkSize[target]);
      for (let b = startBatch; b < batches.length; b++) {
        const batch = batches[b]!;
        const { error } = await fromAny("import_staging").upsert(
          [{
            batch_id: state.batchId,
            company_id: companyId,
            target,
            seq: b,
            payload: batch,
          }],
          { onConflict: "batch_id,target,seq" },
        );
        if (error) throw describeError("رفع البيانات", error);
        uploadedRows += batch.length;
        state.uploaded[target] = Math.min((b + 1) * chunkSize[target], rows.length);
        saveState(storageKey, state);
        onProgress({ stage: "upload", done: Math.min(uploadedRows, totalRows), total: totalRows });
      }
    }

    // The commit goes in one small server call per staged chunk, in the upload order. One call for all
    // 82k rows ran past the database's 8 s limit for signed-in users (it surfaced as error 522). A chunk
    // writes its own rows with "on conflict do nothing" and deletes its staging row, so repeating a call
    // is harmless, and the position saved after each one lets a retry carry on from there.
    const chunksOf = (t: Target) => Math.ceil(rowsByTarget[t].length / chunkSize[t]);
    const totalChunks = TARGETS.reduce((n, t) => n + chunksOf(t), 0);
    let doneChunks = TARGETS.reduce((n, t) => n + Math.min(state.committed[t] ?? 0, chunksOf(t)), 0);
    onProgress({ stage: "commit", done: doneChunks, total: totalChunks });
    for (const target of TARGETS) {
      const n = chunksOf(target);
      for (let b = Math.min(state.committed[target] ?? 0, n); b < n; b++) {
        const { data: ans, error } = await callRpc("commit_legacy_chunk", { p_batch: state.batchId, p_target: target, p_seq: b });
        if (error) throw commitError("تثبيت الاستيراد", error);
        const a = (ans ?? {}) as { found?: boolean; rows?: number; received?: number; skipped?: number };
        if (!target.startsWith("zero_")) {
          const sent = chunk(rowsByTarget[target], chunkSize[target])[b]?.length ?? 0;
          // A chunk the server no longer had counts as all skipped, never as written. The server's
          // own count is used when it answers with one (commit_legacy_chunk after the new SQL);
          // before that it only says how many it wrote, and the difference is the shortfall.
          const wrote = a.found === false ? 0 : Number(a.rows ?? sent);
          const short = a.found === false ? sent : Number(a.skipped ?? sent - wrote);
          if (short > 0) skippedBy[target] = (skippedBy[target] ?? 0) + short;
        }
        state.committed[target] = b + 1;
        saveState(storageKey, state);
        doneChunks++;
        onProgress({ stage: "commit", done: doneChunks, total: totalChunks });
      }
    }
    const { data, error } = await callRpc("commit_legacy_finalize", { p_batch: state.batchId });
    if (error) throw commitError("إنهاء الاستيراد", error);
    // The company is on different data from this moment: every copy saved on a phone before now
    // is about figures that no longer exist. Stamped here rather than inside the import function,
    // so the function on the server stays exactly the version that is already running.
    await stampDataEpoch();
    const counts = (data ?? {}) as Record<string, number>;
    // The server reports what the company holds now. Fewer invoices than the plan promised means the
    // staged rows were gone before they were written (cleared on the server, or a different batch):
    // the saved position is then worthless, so it is dropped and the next try uploads the file again.
    const skippedNote = Object.entries(skippedBy)
      .map(([k, n]) => `${LABELS[k as Target]}: ${n}`)
      .join("، ");
    if (plan.invoices.length > 0 && Number(counts["company_invoices"] ?? 0) < plan.invoices.length) {
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // nothing to clear
      }
      throw new Error(
        `التثبيت مرجعش بعدد الفواتير المتوقع (${Number(counts["company_invoices"] ?? 0)} من ${plan.invoices.length}). ${skippedNote ? `اللي السيرفر ما كتبوش: ${skippedNote} (موجودين بنفس المعرّف أو نفس الرقم).` : "السيرفر ما قالش إنه تخطى حاجة."} اللي اتثبت فضل في الحساب زي ما هو، وما اتمسحش حاجة.`,
      );
    }

    try {
      localStorage.removeItem(storageKey);
    } catch {
      // nothing to clear
    }
    onProgress({ stage: "done", done: 1, total: 1 });
    // Whatever the server refused is said on the screen even when the import as a whole worked:
    // a table that came in short is not a success story.
    const skippedTotal = Object.values(skippedBy).reduce((sum, n) => sum + Number(n || 0), 0);
    return {
      skipped: { ...skippedBy },
      skippedNote: skippedTotal > 0 ? skippedNote : null,
    };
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

/**
 * Marks the company's data as replaced (best effort on purpose).
 *
 * The import has already landed when this runs, and a database without the epoch file answers
 * "no such function" - neither may turn a finished import into a failed one.
 */
async function stampDataEpoch(): Promise<void> {
  try {
    const { error } = await callRpc("bump_data_epoch", {});
    if (error) console.warn("data epoch: not stamped after the import", error);
  } catch (e) {
    console.warn("data epoch: not stamped after the import", e);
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

/**
 * بصمة الملف اللي بيتستورد: SHA-256 لأول ميجا + الطول الكلي.
 *
 * مفتاح الاستئناف كان للشركة بس، والبصمة كانت ملخص أرقام — فملفين مختلفين بنفس الإحصائيات
 * (نفس عدد الفواتير والإجمالي والفترة) كانوا يكمّلوا على نفس الحالة ويخلطوا البيانات. البصمة دي
 * بتخص الملف نفسه، والاستئناف بيبقى ليه معنى واحد: نفس الملف، بعد انقطاع.
 */
export async function fileFingerprint(buffer: ArrayBuffer): Promise<string> {
  // **آخر الملف جزء من البصمة**: كان أول ميجا بس، فملفين ٢ ميجا بيتختلفوا عند ١٫٥ ميجا كانوا
  // ياخدوا نفس البصمة والاستئناف يخلط بيانات ملفين (١٨ ديسمبر ٢٠٢٦). بقى: أول ميجا + آخر ميجا
  // + الطول الكلي.
  const head = buffer.slice(0, Math.min(buffer.byteLength, 1024 * 1024));
  const tailStart = Math.max(0, buffer.byteLength - 1024 * 1024);
  const tail = buffer.slice(tailStart);
  const whole = new Uint8Array(head.byteLength + tail.byteLength);
  whole.set(new Uint8Array(head), 0);
  whole.set(new Uint8Array(tail), head.byteLength);
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.subtle) {
    const digest = await c.subtle.digest("SHA-256", whole);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  }
  // متصفح قديم بلا SubtleCrypto: طول الملف + بصمة بايتات بسيطة.
  let h = 0;
  for (let i = 0; i < whole.length; i += 97) h = (h * 31 + whole[i]!) | 0;
  return `${buffer.byteLength}-${(h >>> 0).toString(16)}`;
}
