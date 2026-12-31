import { beforeEach, describe, expect, it, vi } from "vitest";
import { scopeKey } from "./rep-scope";

/**
 * التنزيل اللي بيتقطع ما يمسحش نسخة أحسن منه.
 *
 * على موبايل مينا: السندات كانت كاملة (٣٨٩٧)، وبعد تحديث، محاولة تنزيل جديدة اتقطعت عند ٢٠٠٠ صف،
 * والحفظ الجزئي **كتب فوق النسخة الكاملة**. النتيجة: «ناقص 1897 مستند» على جهاز كان كامل، والأرقام
 * اتقفلت. الحفظ الجزئي المفروض يحفظ تقدّم الاستكمال، مش يرمي اللي على الجهاز.
 */
const store: Record<string, unknown> = {};
/**
 * **الحفظ الجزئي بيكتب الاسم المقيّد** (٢٦ ديسمبر ٢٠٢٦، `data.ts:920-927`): `savePartialList` بقت
 * بتقرا وتكتب `payments:<scope>` — نفس الاسم اللي الـpersister والـflush بيكتبوا بيه — والاسم
 * المجرّد بقى أساس احتياطي بس. التست كان بيقرا المجرّد، فكان بيقول «الجزئي ما اتحفظش» وهو اتحفظ في
 * الاسم الصح. القاعدة اللي بيحرسها زي ما هي: **الجزئي ما يصغّرش النسخة، والاستكمال الأطول بيتكتب**.
 */
const savedCopy = (list: string): unknown[] | undefined =>
  (store[list + ":" + scopeKey()] as unknown[] | undefined) ?? (store[list] as unknown[] | undefined);
const markers: Record<string, unknown> = {};
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => store[key]),
    writeOfflineEntry: vi.fn(async (_u: string, key: string, entry: { data: unknown }) => {
      store[key] = entry.data;
    }),
    storedUserId: () => "u1",
    withOfflineFallback: (_k: unknown, fn: (s?: AbortSignal) => Promise<unknown>) => fn(),
    noteDownloadBytes: () => {},
    downloadModeOn: () => true,
    markServedFromDevice: () => {},
    servedCopiesSnapshot: () => [],
    NO_DEADLINE: 0,
    FIGURE_WAIT_MS: 1,
    DOWNLOAD_WAIT_MS: 1,
    isOfflineNow: () => false,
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
vi.mock("@/lib/auth-session", () => ({ storedUserId: () => "u1" }));
vi.mock("@/lib/session", () => ({ currentUserId: async () => "u1" }));
vi.mock("@/lib/resumable-list", async (io) => ({
  ...(await io<typeof import("./resumable-list")>()),
  readResumeMarker: () => markers["m"] ?? null,
  writeResumeMarker: (_u: string, _l: string, m: unknown) => {
    markers["m"] = m;
  },
  clearResumeMarker: () => {
    delete markers["m"];
  },
  resumeFrom: () => 0,
}));

import { savePartialList } from "./data";

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  for (const k of Object.keys(markers)) delete markers[k];
});

describe("الحفظ الجزئي", () => {
  it("ما بيصغّرش النسخة اللي على الجهاز", async () => {
    store["payments"] = Array.from({ length: 3897 }, (_, i) => ({ id: `p${i}` }));
    await savePartialList("u1", "payments", Array.from({ length: 2000 }, (_, i) => ({ id: `p${i}` })), 3897);
    expect((savedCopy("payments") as unknown[]).length).toBe(3897);
    // وتقدّم الاستكمال بيتسجّل زي ما هو
    expect((markers["m"] as { rows: number }).rows).toBe(2000);
  });

  it("وبيكتب الجزئي لو هو أطول من اللي موجود (استكمال حقيقي)", async () => {
    store["payments"] = Array.from({ length: 2000 }, (_, i) => ({ id: `p${i}` }));
    await savePartialList("u1", "payments", Array.from({ length: 2500 }, (_, i) => ({ id: `p${i}` })), 3897);
    expect((savedCopy("payments") as unknown[]).length).toBe(2500);
  });
});
