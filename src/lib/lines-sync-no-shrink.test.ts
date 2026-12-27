import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **ضغطة «نسخة احتياطية» كانت بتمسح بنود الفواتير من الجهاز** (٢٦ ديسمبر ٢٠٢٦).
 *
 * على جهاز مينا: ٩:٢١ م الشاشة بتقول «٧٠٬٤٨٧ سجل»، ٩:٤٦ م بتقول «١٧٬٠٥٦ سجل». اللي حصل في النص:
 * تصدير نسخة، ومحاولة استرجاع. مسار التنزيل بيمسح المصفوفة اللي في إيده (`rows.length = 0`) عشان
 * يعيد التنزيل من الأول، والسيرفر ميت فمفيش بديل، وبعدها `save(rows)` بتكتب اللي جمعه فوق الجدول كله.
 *
 * التستات دي بتقيس القاعدة: **ميرور `invoice_items` ما ينقصش**، مهما كان المسار.
 */

type Row = { id: string; invoice_id?: string };

let onDevice: Row[] = [];
const writes: number[] = [];
let localOnly = false;
let serverTotal = 0;
let pages: Row[][] = [];

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async () => onDevice),
    writeOfflineEntry: vi.fn(async (_u: string, _n: string, entry: { data: Row[] }) => {
      writes.push(entry.data.length);
      onDevice = entry.data;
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
vi.mock("@/lib/session", () => ({ currentUserId: async () => "u-1" }));
vi.mock("@/lib/local-only", () => ({ isLocalOnly: () => localOnly }));
vi.mock("@/integrations/supabase/client", () => {
  const chain: Record<string, unknown> = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    gt: () => chain,
    /**
     * الصفحات بتتسحب من الطابور بـ`shift` مش بعدّاد: العدّاد كان بيفضل شغال بين التستات، فالتست
     * التالت كان بيبدأ من صفحة ٥ وياخد ٥ صفحات بس (١٥٠٠ بدل ٣٠٠٠). `pages` بتتفرّغ في `beforeEach`.
     */
    abortSignal: async () => ({ data: pages.shift() ?? [], error: null }),
    // عدّاد السيرفر (`serverCount`) بيمر من نفس السلسلة وينتهي بـ`await`.
    then: (res: (v: unknown) => unknown) => Promise.resolve({ count: serverTotal, error: null }).then(res),
  };
  return { supabase: { from: () => chain } };
});

const { syncInvoiceLines } = await import("./lines-sync");

const rows = (n: number, from = 0): Row[] => Array.from({ length: n }, (_, i) => ({ id: `r${from + i}`, invoice_id: `i${from + i}` }));

describe("ميرور بنود الفواتير ما ينقصش", () => {
  beforeEach(() => {
    onDevice = rows(3000);
    writes.length = 0;
    localOnly = false;
    serverTotal = 1000;
    pages = [];
  });

  it("الجهاز فيه ٣٠٠٠ والسيرفر بيرجّع ٤٩٧: الميرور بيفضل ٣٠٠٠ على الأقل", async () => {
    pages = [rows(497, 90_000), []];
    await syncInvoiceLines();
    expect(onDevice.length).toBeGreaterThanOrEqual(3000);
    // ولا كتابة واحدة نزلت بالعدد تحت اللي كان على الجهاز.
    for (const n of writes) expect(n).toBeGreaterThanOrEqual(3000);
  });

  it("السيرفر ميت (ولا صفحة رجعت): الميرور ما بينقصش", async () => {
    pages = [[]];
    await syncInvoiceLines();
    expect(onDevice.length).toBe(3000);
    for (const n of writes) expect(n).toBeGreaterThanOrEqual(3000);
  });

  it("جهاز فاضي وتنزيل نضيف ٣٠٠٠: لسه شغال عادي", async () => {
    onDevice = [];
    serverTotal = 3000;
    pages = Array.from({ length: 10 }, (_, p) => rows(300, p * 300)).concat([[]]);
    await syncInvoiceLines();
    expect(onDevice.length).toBe(3000);
  });

  it("الوضع المحلي: مفيش سيرفر نطابق معاه، ولا كتابة", async () => {
    localOnly = true;
    serverTotal = 1000;
    pages = [rows(497, 90_000)];
    const seen: number[] = [];
    const result = await syncInvoiceLines({ onProgress: (p) => seen.push(p.rows) });
    expect(result.stopped).toBe(true);
    expect(writes).toHaveLength(0);
    expect(onDevice.length).toBe(3000);
    expect(seen[seen.length - 1]).toBe(3000);
  });
});
