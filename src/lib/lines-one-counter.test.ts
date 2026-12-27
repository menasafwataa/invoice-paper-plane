import { describe, expect, it, vi } from "vitest";

/**
 * العدّاد واحد: سطر التحميل والبادج فوقه بيقروا نفس الرقم.
 *
 * الشاشة كانت بتعدّ البنود من مصدرين: `linesOnDevice` (اللي عارف مرآة التقارير) و`countInvoices`
 * في تقدّم التنزيل (اللي عارف نسخة التنزيل بس). جهاز عنده سنة بنود في المرآة كان بيقرا
 * «من الموبايل ٣٤٠ فاتورة» فوق سطر بيقول «بنود ٠ فاتورة» — رقمين لنفس الحاجة، فمافيش واحد فيهم
 * بيتصدّق. الاختبار ده بيقارن الرقمين على نفس الجهاز، مش نص الكود.
 */

const mirror = {
  rows: [
    { id: "i1", invoice_items: [{ id: "l1" }, { id: "l2" }] },
    { id: "i2", invoice_items: [{ id: "l3" }] },
  ],
  fromIso: "2025-12-14T00:00:00.000Z",
  savedAt: 1,
};

let downloaded: unknown[] | undefined;

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async () => downloaded),
    writeOfflineEntry: vi.fn(async () => undefined),
    readLinesMirror: vi.fn(async () => mirror),
  };
  return {
    ...__m,
    writeOfflineEntryAnyName: async (userId: string, name: string, entry: unknown) => {
      const base = String(name).split(":")[0] ?? "";
      for (const alias of base && base !== name ? [name, base] : [name]) {
        await (__m as any).writeOfflineEntry(userId, alias, entry);
      }
    },
    readOfflineEntryAnyName: async (name: string, uid?: string | null) => {
      const base = String(name).split(":")[0] ?? "";
      const aliases = base && base !== name ? [name, base] : [name];
      let first: unknown;
      let seen = false;
      for (const alias of aliases) {
        const row = await (__m as any).readOfflineEntry(alias, uid);
        if (row === undefined) continue;
        if (!seen) { first = row; seen = true; }
        if (!(Array.isArray(row) && row.length === 0)) return row;
      }
      return seen ? first : undefined;
    },
  };
})());
vi.mock("@/lib/session", () => ({ currentUserId: async () => "u-1" }));
vi.mock("@/integrations/supabase/client", () => {
  const empty = { data: [], error: null, count: 0 };
  const chain: Record<string, unknown> = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    gt: () => chain,
    abortSignal: async () => ({ data: [], error: null }),
    then: (res: (v: unknown) => unknown) => Promise.resolve(empty).then(res),
  };
  return { supabase: { from: () => chain } };
});

import { linesOnDevice, syncInvoiceLines, type LinesProgress } from "./lines-sync";

const first = (a: LinesProgress[]): LinesProgress => a[0] as LinesProgress;
const last = (a: LinesProgress[]): LinesProgress => a[a.length - 1] as LinesProgress;

describe("عدّاد البنود من مصدر واحد", () => {
  it("تقدّم التنزيل بيقول نفس اللي البادج بيقوله لما البنود في المرآة بس", async () => {
    downloaded = undefined;
    const badge = await linesOnDevice();
    const seen: LinesProgress[] = [];
    await syncInvoiceLines({ onProgress: (p) => seen.push(p) });
    const done = last(seen);
    expect(done.done).toBe(true);
    expect({ rows: done.rows, invoices: done.invoices }).toEqual(badge);
    // والبادج نفسه ما اتغيّرش: ٣ صفوف على فاتورتين زي الأول.
    expect(badge).toEqual({ rows: 3, invoices: 2 });
    // وأول حدث (قبل أي صفحة) بيقول الرقم الصح كمان، مش صفر.
    expect({ rows: first(seen).rows, invoices: first(seen).invoices }).toEqual(badge);
  });

  it("ولما نسخة التنزيل فيها صفوف، الرقمين بيفضلوا نفس الحاجة", async () => {
    downloaded = [{ id: "l9", invoice_id: "i9" }];
    const badge = await linesOnDevice();
    const seen: LinesProgress[] = [];
    await syncInvoiceLines({ onProgress: (p) => seen.push(p) });
    const done = last(seen);
    expect({ rows: done.rows, invoices: done.invoices }).toEqual(badge);
    expect(badge).toEqual({ rows: 1, invoices: 1 });
  });
});
