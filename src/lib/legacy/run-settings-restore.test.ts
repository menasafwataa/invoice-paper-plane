import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **استيراد مرفوض ما بيسيبش كتابة** (١٩ ديسمبر ٢٠٢٦).
 *
 * `runImport` بيصفّر `notify_invoice_over` و`notify_discount_pct` على صف الشركة عشان ما تطلعش
 * تنبيهات على ٨٢ ألف صف مستورد، ويرجّعهم في `finally`. لكن التصفير كان **قبل** حارس «في الحساب
 * فاتورة استيراد سابق»، والحارس بيرمي برّه الـ`try/finally` — فالاستيراد المرفوض كان بيرجّع
 * ٥٠٠٠/٥ لـ**٠/٠** ويسيبهم كده، والمالك ما بيعرفش إن تنبيهاته اتقفلت.
 */
const updates: Record<string, unknown>[] = [];
let companyUpdateError: unknown = null;

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      select: (_cols?: unknown, opts?: { count?: string; head?: boolean }) => {
        if (table === "companies") {
          return { eq: () => ({ maybeSingle: async () => ({ data: { notify_invoice_over: 5000, notify_discount_pct: 5 } }) }) };
        }
        // the guard's count query
        return {
          eq: () => ({
            like: async () => ({ count: 3, error: null }),
          }),
        };
      },
      update: (patch: Record<string, unknown>) => ({
        eq: async () => {
          updates.push(patch);
          return { error: companyUpdateError };
        },
      }),
      upsert: async () => ({ error: null }),
    }),
    rpc: async () => ({ data: null, error: null }),
  },
}));

import { runImport } from "./run";
import type { ImportPlan } from "./plan";

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}` }));

const plan = () =>
  ({
    stats: { invoices: 2, lines: 1, partiesNew: 0, salesTotal: 100, dateFrom: null, dateTo: null },
    products: [],
    customers: [],
    suppliers: [],
    invoices: rows(2),
    items: rows(1),
    payments: [],
    zeroCustomers: [],
    zeroSuppliers: [],
  }) as unknown as ImportPlan;

describe("إعدادات تنبيه المالك أثناء الاستيراد", () => {
  beforeEach(() => {
    localStorage.clear();
    updates.length = 0;
    companyUpdateError = null;
  });

  it("استيراد مرفوض: مفيش أي كتابة على صف الشركة — القيم فضلت ٥٠٠٠/٥", async () => {
    await expect(runImport(plan(), "co-1", "import-state-co-1", () => {})).rejects.toThrow(/استيراد سابق/);
    expect(updates).toEqual([]);
  });

  it("الحارس بيرمي قبل التصفير — حتى لو القيم كانت متسجلة على الجهاز", async () => {
    localStorage.setItem("notify-backup:co-1", JSON.stringify({ notify_invoice_over: 5000, notify_discount_pct: 5 }));
    await expect(runImport(plan(), "co-1", "import-state-co-1", () => {})).rejects.toThrow(/استيراد سابق/);
    expect(updates).toEqual([]);
  });
});
