import { describe, expect, it, vi } from "vitest";

/**
 * **تكرار الحالة الحقيقية من جهاز المراجع** (٢٤ ديسمبر ٢٠٢٦، 1.9.257).
 *
 * اللي كان على الجهاز بالحرف:
 * - مدخل `customers` في التخزين = `[]` — مفيش صف طرف مخزّن.
 * - الأطراف موجودة **كعمليات في الطابور** (`op:"party"`, `args.id = null`, `clientId` بمعرّف الطرف).
 * - مستند واحد بس: فاتورة `credit_sale` بـ`party_id` = نفس `clientId`، إجمالي ٥٠، مدفوع ٢٠.
 * - كاش `party_balances` = `{rows: [], withOpening: false}`.
 *
 * المتوقع: أحمد علي = ٥٠٠ + ٥٠ − ٢٠ = **٥٣٠**، وسعيد = ٢٠٠، ومحمود = ٣٠٠.
 */
const WRITES = [
  { qid: "L-my1qhgt2-acc3", clientId: "acc37f45-13a9-488d-9ed8-5793d0c64adb", name: "أحمد علي", opening: 500 },
  { qid: "L-my1sut24-7e98", clientId: "7e9814a8-0000-0000-0000-000000000000", name: "سعيد فتحي", opening: 200 },
  { qid: "L-my1tfwlq-3e6d", clientId: "3e6d0a18-0000-0000-0000-000000000000", name: "محمود سامي", opening: 300 },
];

vi.mock("@/lib/freeze-probe", () => ({ noteMirrorRead: () => {} }));
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => (key === "customers" ? [] : undefined)),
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
vi.mock("@/lib/offline-queue", () => ({ readQueue: vi.fn(() => []) }));
vi.mock("@/lib/write-queue", () => ({
  readWrites: vi.fn(() =>
    WRITES.map((w) => ({
      qid: w.qid,
      clientId: w.clientId,
      op: "party",
      createdAt: Date.parse("2026-12-24T10:00:00Z"),
      attempts: 0,
      args: { kind: "customers", id: null, payload: { name: w.name, opening_balance: w.opening } },
    })),
  ),
}));

const { readAll } = await import("@/lib/read-all");
const { devicePartyBalances } = await import("@/lib/party-balances");

describe("حالة جهاز المراجع: أطراف في الطابور بس", () => {
  it("صفوف الأطراف بتتبني من الطابور بمعرّف clientId", async () => {
    const rows = (await readAll("parties")) as Array<{ id?: string; name?: string; opening_balance?: number }>;
    const ahmed = rows.find((r) => r.name === "أحمد علي");
    expect(ahmed?.id).toBe("acc37f45-13a9-488d-9ed8-5793d0c64adb");
    expect(Number(ahmed?.opening_balance)).toBe(500);
  });

  it("الرصيد = الافتتاحي + المستند = ٥٣٠ لأحمد، والبقية افتتاحيهم", async () => {
    const parties = (await readAll("parties")) as never[];
    const map = devicePartyBalances({
      customers: parties as never,
      suppliers: [],
      invoices: [
        { id: "L-CR-00004", party_id: "acc37f45-13a9-488d-9ed8-5793d0c64adb", invoice_type: "credit_sale", total: 50, paid_amount: 20, created_at: "2026-12-24T10:00:00Z" },
      ] as never,
      payments: [],
    });
    expect(map.get("customer:acc37f45-13a9-488d-9ed8-5793d0c64adb")).toBe(530);
    expect(map.get("customer:7e9814a8-0000-0000-0000-000000000000")).toBe(200);
    expect(map.get("customer:3e6d0a18-0000-0000-0000-000000000000")).toBe(300);
  });
});
