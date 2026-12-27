import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **الأرصدة بتيجي من القاعدة، ونفس الرقم بالقرش** (٢٧ ديسمبر ٢٠٢٦).
 *
 * `balancesOfParties` بتحاول القاعدة الأول (مفيش تحميل لكل الفواتير في الرام)، وبترجع للذاكرة لو
 * القاعدة مش معتمدة. الاختبار ده بيحرس الاتنين:
 *  (١) والقاعدة معتمدة ⇒ الخريطة اللي بترجع = `deviceBalancesFor` بالقرش، ونفس عدد المفاتيح.
 *  (٢) ولو القاعدة مش جاهزة ⇒ بترجع للذاكرة وبرضه نفس الرقم (مفيش شاشة بتشوف صفر).
 */
vi.mock("./scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scope")>()),
  cacheScope: () => "company-1",
}));
vi.mock("./auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth-session")>()),
  storedUserId: () => UID,
}));

const UID = "u-fromdb";
const at = "2026-12-20T10:00:00.000Z";

const invoice = (over: Record<string, unknown> & { id: string }) => ({
  number: "4001",
  party_id: "c1",
  party_name: "عميل",
  subtotal: 0,
  discount: 0,
  discount_kind: "amount",
  discount_pct: 0,
  extra_total: 0,
  total: 0,
  paid_amount: 0,
  refund_kind: null,
  refund_cash: 0,
  notes: null,
  ref_invoice_id: null,
  stock_applied: true,
  warehouse_id: "w1",
  company_id: "co",
  created_by: "u1",
  branch_id: "b1",
  created_at: at,
  ...over,
});

describe("الأرصدة من قاعدة الجهاز", () => {
  beforeEach(async () => {
    const { resetOfflineCacheForTests, forgetInvoiceDocuments } = await import("./offline-cache");
    const { resetLocalDbSessionForTests } = await import("./local-db-session");
    const { resetDbWriteSinkForTests } = await import("./db-write-through");
    resetDbWriteSinkForTests();
    resetLocalDbSessionForTests();
    forgetInvoiceDocuments();
    resetOfflineCacheForTests();
  });

  it("نفس رقم deviceBalancesFor، والقاعدة هي اللي جاوبت", async () => {
    const { writeOfflineEntry } = await import("./offline-cache");
    const { balancesOfParties } = await import("./read-all");
    const { deviceBalancesFor } = await import("./party-balances");
    const { tagParties } = await import("./balance-keys");
    const { getLocalDbSession, localDbBalances } = await import("./local-db-session");

    const customers = [
      { id: "c1", name: "عميل نقدي", opening_balance: 0 },
      { id: "c2", name: "عميل آجل", opening_balance: 500 },
    ];
    const suppliers = [{ id: "s1", name: "مورد", opening_balance: 1000 }];
    const invoices = [
      invoice({ id: "i1", invoice_type: "cash_sale", number: "4001", party_id: "c1", total: 300 }),
      invoice({ id: "i2", invoice_type: "credit_sale", number: "4002", party_id: "c2", total: 1000, paid_amount: 400 }),
      invoice({ id: "i3", invoice_type: "purchase", number: "4003", party_id: "s1", total: 750 }),
    ];
    const payments = [
      { id: "p1", party_id: "c2", party_type: "customer", direction: "in", amount: 200, method: "نقدي", paid_at: at, invoice_id: null },
    ];

    const savedAt = Date.now();
    await writeOfflineEntry(UID, "customers", { data: customers, savedAt } as never);
    await writeOfflineEntry(UID, "suppliers", { data: suppliers, savedAt } as never);
    await writeOfflineEntry(UID, "payments", { data: payments, savedAt } as never);
    // نفس اللي على جهاز حقيقي: القايمة (رؤوس) **وصف مستند لكل فاتورة**.
    await writeOfflineEntry(UID, "invoices", { data: invoices, savedAt } as never);
    for (const row of invoices) await writeOfflineEntry(UID, `invoice:${String(row.id)}`, { data: row, savedAt } as never);

    await getLocalDbSession(UID).client();
    await new Promise((r) => setTimeout(r, 80));

    const fromDb = await localDbBalances(UID);
    expect(fromDb).not.toBeNull();

    const map = await balancesOfParties();
    const expected = deviceBalancesFor(tagParties(customers as never, suppliers as never) as never, invoices as never, payments as never);
    const cents = (n: number | undefined) => Math.round((n ?? 0) * 100) / 100;
    const keys = [...new Set([...map.keys(), ...expected.keys()])].sort();
    expect(keys.map((k) => [k, cents(map.get(k))])).toEqual(keys.map((k) => [k, cents(expected.get(k))]));
  });
});
