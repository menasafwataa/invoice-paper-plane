import { describe, expect, it, vi } from "vitest";

/**
 * **الحالة اللي المراجع عملها على vc260**: عميل جديد «اختبار 260» افتتاحي ٤٠٠ → القايمة ٤٠٠ ✓،
 * وبعد فاتورة آجل ١٠ مدفوعة ١٠ → القايمة ١٠ ✗ (المفروض تفضل ٤٠٠).
 */
const WRITES = [
  { qid: "L-new-1", clientId: "C260", op: "party", createdAt: 1, attempts: 0, args: { kind: "customers", id: null, payload: { name: "اختبار 260", opening_balance: 400 } } },
];
const QUEUE = [
  {
    localId: "L-inv-1",
    invoice: { party_id: "C260", invoice_type: "credit_sale", total: 10, paid_amount: 10, created_at: "2026-12-24T18:00:00Z" },
    items: [],
    createdAt: Date.parse("2026-12-24T18:00:00Z"),
    invoiceSent: false,
  },
];

vi.mock("@/lib/freeze-probe", () => ({ noteMirrorRead: () => {} }));
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = { readOfflineEntry: vi.fn(async () => undefined), lastUserId: vi.fn(async () => "u1") };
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
vi.mock("@/lib/offline-queue", () => ({ readQueue: vi.fn(() => QUEUE) }));
vi.mock("@/lib/write-queue", () => ({ readWrites: vi.fn(() => WRITES) }));

const { balancesOfParties } = await import("@/lib/read-all");
const { partyBalanceMapOf } = await import("@/lib/pending");

describe("افتتاحي ٤٠٠ + فاتورة آجل ١٠ مدفوعة ١٠", () => {
  it("الخريطة اللي بتغذي القايمة = ٤٠٠", async () => {
    const map = await balancesOfParties();
    console.log("BALANCES_OF_PARTIES", [...map.entries()]);
    expect(map.get("customer:C260")).toBe(400);
  });

  it("خريطة الشاشة (partyBalanceMapOf) = ٤٠٠ كمان", () => {
    const { map } = partyBalanceMapOf({
      server: { rows: [], withOpening: true } as never,
      serverInvoices: [],
      serverPayments: [],
      // الصف على الجهاز بصفر والافتتاحي في الطابور — زي ما بيحصل بعد ما يتكتب الطرف.
      customers: [{ id: "C260", name: "اختبار 260", opening_balance: 0 }] as never,
      suppliers: [],
      counts: null,
      queue: QUEUE as never,
      writes: WRITES as never,
    });
    console.log("PARTY_BALANCE_MAP", [...map.entries()]);
    expect(map.get("customer:C260")).toBe(400);
  });
});
