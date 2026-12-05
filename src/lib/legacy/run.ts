import { supabase } from "@/integrations/supabase/client";
import type { ImportPlan } from "./plan";

const fromAny = (table: string) => (supabase.from as unknown as (t: string) => any)(table);

export interface RunProgress {
  stage: "products" | "customers" | "suppliers" | "invoices" | "items" | "payments" | "done";
  done: number;
  total: number;
}

interface ResumeState {
  stage: number;
  done: number;
}

const STAGES = ["products", "customers", "suppliers", "invoices", "items", "payments"] as const;
type Stage = (typeof STAGES)[number];

// Stage name -> real table. "items" is a label only; the table is invoice_items.
const STAGE_TABLE: Record<Stage, string> = {
  products: "products",
  customers: "customers",
  suppliers: "suppliers",
  invoices: "invoices",
  items: "invoice_items",
  payments: "payments",
};

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

const STAGE_AR: Record<Stage, string> = {
  products: "الأصناف",
  customers: "العملاء",
  suppliers: "الموردين",
  invoices: "الفواتير",
  items: "أصناف الفواتير",
  payments: "السندات",
};

/** PostgREST error -> one line with everything needed to diagnose from a screenshot. */
function describeError(stage: Stage, batch: number, err: unknown): Error {
  const e = err as { code?: string; message?: string; details?: string; hint?: string };
  const parts = [
    `المرحلة: ${STAGE_AR[stage]} (دفعة ${batch + 1})`,
    e?.code ? `كود ${e.code}` : null,
    e?.message ?? String(err),
    e?.details ? `تفاصيل: ${e.details}` : null,
    e?.hint ? `تلميح: ${e.hint}` : null,
  ].filter(Boolean);
  return new Error(parts.join(" — "));
}

/**
 * Runs an approved plan in batches. Idempotent: every row has a deterministic
 * id and duplicates are ignored, so a resume or full re-run is safe.
 * Progress is persisted so an interrupted phone can pick up where it stopped.
 */
export async function runImport(
  plan: ImportPlan,
  companyId: string,
  storageKey: string,
  onProgress: (p: RunProgress) => void,
): Promise<void> {
  // Silence the large-invoice / high-discount notifications for the duration
  // of the import, then restore the owner's thresholds.
  let restore: { notify_invoice_over: number | null; notify_discount_pct: number | null } | null = null;
  try {
    const { data } = await fromAny("companies").select("notify_invoice_over, notify_discount_pct").eq("id", companyId).maybeSingle();
    if (data) {
      restore = {
        notify_invoice_over: (data as any).notify_invoice_over ?? null,
        notify_discount_pct: (data as any).notify_discount_pct ?? null,
      };
      // Keep what he had on the device as well: an import killed halfway used to leave the alert
      // thresholds at zero, and then no invoice was ever announced again.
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
  // An import killed halfway left the thresholds at zero on the company. What he had is still on
  // the device, so the next run puts it back instead of restoring zero over zero.
  try {
    const saved = JSON.parse(localStorage.getItem(`notify-backup:${companyId}`) ?? "null") as { notify_invoice_over?: number | null; notify_discount_pct?: number | null } | null;
    if (saved && Number(saved.notify_invoice_over) > 0 && !(Number(restore?.notify_invoice_over ?? 0) > 0)) {
      restore = { notify_invoice_over: Number(saved.notify_invoice_over), notify_discount_pct: Number(saved.notify_discount_pct ?? 3) };
    }
  } catch {
    // nothing saved on the device
  }

  const saved: ResumeState = (() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) ?? "null") ?? { stage: 0, done: 0 };
    } catch {
      return { stage: 0, done: 0 };
    }
  })();

  const stageRows: Record<Stage, unknown[]> = {
    products: plan.products,
    customers: plan.customers,
    suppliers: plan.suppliers,
    invoices: plan.invoices,
    items: plan.items,
    payments: plan.payments,
  };
  const batchSize: Record<Stage, number> = {
    products: 200,
    customers: 200,
    suppliers: 200,
    invoices: 100,
    items: 400,
    payments: 300,
  };

  try {
    for (let s = 0; s < STAGES.length; s++) {
      if (s < saved.stage) continue;
      const stage: Stage = STAGES[s]!;
      const rows = stageRows[stage];
      const batches = chunk(rows, batchSize[stage]);
      const startBatch = s === saved.stage ? Math.floor(saved.done / batchSize[stage]) : 0;
      for (let b = startBatch; b < batches.length; b++) {
        const { error } = await fromAny(STAGE_TABLE[stage]).upsert(batches[b], { onConflict: "id", ignoreDuplicates: true });
        if (error) throw describeError(stage, b, error);
        const done = Math.min((b + 1) * batchSize[stage], rows.length);
        localStorage.setItem(storageKey, JSON.stringify({ stage: s, done } satisfies ResumeState));
        onProgress({ stage, done, total: rows.length });
      }
      localStorage.setItem(storageKey, JSON.stringify({ stage: s + 1, done: 0 } satisfies ResumeState));
    }
    localStorage.setItem(storageKey, JSON.stringify({ stage: STAGES.length, done: 0 } satisfies ResumeState));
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
