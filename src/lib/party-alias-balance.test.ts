import { describe, expect, it, vi } from "vitest";

/**
 * **المستند بيلاقي طرفه مهما كان مفتاحه** (٢٤ ديسمبر ٢٠٢٦، 1.9.259).
 *
 * قياس المراجع على جهاز حقيقي: طرف عنده مستندات = ٠، وطرف من غير مستندات = الافتتاحي صح. يعني
 * الافتتاحي والمستندات قعدوا على مفتاحين مختلفين. الحساب بيوحّد المعرّفات قبل ما يجمع.
 */
const SAVED = [{ id: "U1", name: "أحمد علي", opening_balance: 0 }];
const WRITES = [
  { qid: "L-my1qhgt2-acc3", clientId: "C1", op: "party", args: { kind: "customers", id: "U1", payload: { name: "أحمد علي", opening_balance: 500 } } },
];

vi.mock("@/lib/freeze-probe", () => ({ noteMirrorRead: () => {} }));
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => (key === "customers" ? SAVED : undefined)),
    lastUserId: vi.fn(async () => "u1"),
  };
  return {
    ...__m,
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
vi.mock("@/lib/offline-queue", () => ({
  readQueue: vi.fn(() => [
    {
      localId: "L-CR-00004",
      invoice: { party_id: "C1", invoice_type: "credit_sale", total: 50, paid_amount: 20, created_at: "2026-12-24T10:00:00Z" },
      items: [],
      createdAt: Date.parse("2026-12-24T10:00:00Z"),
      invoiceSent: false,
    },
  ]),
}));
vi.mock("@/lib/write-queue", () => ({
  readWrites: vi.fn(() => WRITES.map((w) => ({ ...w, createdAt: Date.parse("2026-12-24T09:00:00Z"), attempts: 0 }))),
}));

const { balancesOfParties } = await import("@/lib/read-all");

describe("معرّف الطرف ≠ معرّف المستند", () => {
  it("الافتتاحي والمستند بيتجمعوا على مفتاح واحد: ٥٠٠ + ٥٠ − ٢٠ = ٥٣٠", async () => {
    const map = await balancesOfParties();
    expect(map.get("customer:U1")).toBe(530);
  });
});
