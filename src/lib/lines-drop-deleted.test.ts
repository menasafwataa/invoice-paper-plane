import { describe, expect, it, vi } from "vitest";

/**
 * عيب #٢١ من مراجعة المدفوعات (٢٢ ديسمبر ٢٠٢٦): التنزيل كان بيضيف بس. بند اتمسح على السيرفر كان
 * يفضل على الجهاز للأبد، والتقارير أوفلاين تحسبه. العدّاد اللي السيرفر بيرجّعه بيكشف الفرق،
 * والنسخة المحلية بتتعاد من الأول مرة واحدة.
 */

let stored = [
  { id: "a", invoice_id: "i1" },
  { id: "b", invoice_id: "i1" },
  { id: "c", invoice_id: "i2" }, // اتمسح من السيرفر
];
let pagesServed = 0;
const serverRows = [
  [{ id: "a", invoice_id: "i1" }, { id: "b", invoice_id: "i1" }],
];

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async () => stored),
    writeOfflineEntry: vi.fn(async (_u: string, _k: string, entry: { data: unknown[] }) => {
      stored = entry.data as typeof stored;
    }),
    readLinesMirror: vi.fn(async () => undefined),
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
vi.mock("@/lib/session", () => ({ currentUserId: async () => "u1" }));
vi.mock("@/integrations/supabase/client", () => {
  const page = async () => {
    // كل «تمريرة» صفحتين: صفحة فيها الصفين، وصفحة فاضية تخلّص.
    const data = serverRows[0] ?? [];
    pagesServed += 1;
    return { data, error: null };
  };
  const chain: Record<string, unknown> = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    gt: () => chain,
    abortSignal: () => page(),
    then: (res: (v: unknown) => unknown) => Promise.resolve({ count: 2, error: null }).then(res),
  };
  return { supabase: { from: () => chain } };
});

import { syncInvoiceLines } from "./lines-sync";

describe("الصفوف اللي اتشالت من السيرفر", () => {
  it("بتتشال من الجهاز لما التنزيل يلاقي العدّاد أقل", async () => {
    stored = [
      { id: "a", invoice_id: "i1" },
      { id: "b", invoice_id: "i1" },
      { id: "c", invoice_id: "i2" },
    ];
    pagesServed = 0;
    const result = await syncInvoiceLines({});
    expect(result.rows).toBe(2);
    expect(stored.map((r) => r.id)).toEqual(["a", "b"]);
  });
});
