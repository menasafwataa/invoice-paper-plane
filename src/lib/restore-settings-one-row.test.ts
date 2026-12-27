import { Blob as NodeBlob } from "node:buffer";
globalThis.Blob = NodeBlob as unknown as typeof Blob;
import { describe, expect, it, vi } from "vitest";

/**
 * **الاستعادة مرتين: الإعدادات لازم تفضل صف واحد** (٢٤ ديسمبر ٢٠٢٦).
 *
 * `app_settings` مالهاش `id`، فالصفوف اللي بلا معرّف كانت بتاخد مفتاح جديد كل استعادة
 * (`#n0`، `#n1`…). بعد استعادتين الكاش كان فيه صفّين، وأول واحد هو اللي بيتقرا — يعني
 * إعدادات قديمة بترجع تظهر بعد ما المستخدم يستورد نسخة أحدث.
 *
 * القياس من `restoreBackup` نفسها (الطريق المحلي) على مخزن مرايا واحد.
 */
const mirror: Record<string, unknown> = {};
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => mirror[key]),
    writeOfflineEntry: vi.fn(async (_userId: string, key: string, entry: { data: unknown }) => {
      mirror[key] = entry.data;
    }),
    writeOfflineEntryOnly: vi.fn(async (_userId: string, key: string, entry: { data: unknown }) => {
      mirror[key] = entry.data;
    }),
    readLinesMirror: vi.fn(async () => undefined),
    lastUserId: vi.fn(async () => "u1"),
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
vi.mock("@/lib/offline-queue", () => ({ readQueue: vi.fn(() => []) }));
vi.mock("@/lib/write-queue", () => ({ readWrites: vi.fn(() => []) }));
vi.mock("@/lib/local-only", () => ({ isLocalOnly: () => true }));
vi.mock("@/lib/scope", () => ({ activeCompanyId: () => "co1" }));

const { restoreBackup } = await import("./backup");

const file = () => ({
  products: [{ id: "p1", name: "صنف", qty: 5 }],
  app_settings: [{ shop_name: "المحل", company_id: "co1" }],
});

describe("الاستعادة مرتين: الإعدادات صف واحد", () => {
  it("بعد استعادتين الكاش فيه صف إعدادات واحد وصف صنف واحد", async () => {
    for (const k of Object.keys(mirror)) delete mirror[k];
    await restoreBackup(file());
    await restoreBackup(file());
    const settings = mirror["settings"] as unknown[];
    const products = mirror["products"] as unknown[];
    expect(Array.isArray(settings)).toBe(true);
    expect(settings.length).toBe(1);
    expect(Array.isArray(products)).toBe(true);
    expect(products.length).toBe(1);
  });
});
