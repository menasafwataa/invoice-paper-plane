import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **الحفظ بيوصل للقاعدة في نفس اللحظة** (٢٧ ديسمبر ٢٠٢٦).
 *
 * الأرصدة بقت من قاعدة الجهاز بـSQL، ولو الصف اتكتب في الكاش بس، الرقم على الشاشة بيفضل قديم لحد
 * إعادة فتح البرنامج. الاختبار ده بيمشي على **مسار الكتابة الحقيقي** (`writeOfflineEntry` /
 * `removeOfflineEntry`) وبيقيس الرصيد من القاعدة بعده مباشرة — من غير إعادة فتح ولا إعادة بناء.
 *
 * الحالات اللي مينا طلبها بالاسم: حفظ فاتورة · تعديل فاتورة محفوظة · حذف فاتورة · مرتجع · سند قبض ·
 * سند صرف · حذف سند.
 */
vi.mock("./scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scope")>()),
  cacheScope: () => "company-1",
}));
vi.mock("./auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth-session")>()),
  storedUserId: () => UID,
}));

const UID = "u-writethrough";
const at = "2026-12-20T10:00:00.000Z";

const baseInvoice = (over: Record<string, unknown>) => ({
  number: "3001",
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

const balanceOf = async (key: string) => {
  const { getLocalDbSession } = await import("./local-db-session");
  const { partyBalancesExactSql } = await import("./local-db");
  const client = await getLocalDbSession(UID).client();
  const rows = (await client!.request<Array<{ key: string; balance: number }>>({ kind: "balancesExact" })) ?? [];
  const map = new Map(rows.map((r) => [r.key, r.balance]));
  void partyBalancesExactSql; // نفس الدالة اللي الشاشة هتقرا بيها
  return Math.round((map.get(key) ?? 0) * 100) / 100;
};

describe("كتابة القاعدة مع الكاش", () => {
  beforeEach(async () => {
    const { resetOfflineCacheForTests, forgetInvoiceDocuments } = await import("./offline-cache");
    const { resetLocalDbSessionForTests } = await import("./local-db-session");
    const { resetDbWriteSinkForTests } = await import("./db-write-through");
    resetDbWriteSinkForTests();
    resetLocalDbSessionForTests();
    forgetInvoiceDocuments();
    resetOfflineCacheForTests();
  });

  afterEach(async () => {
    const { resetLocalDbSessionForTests } = await import("./local-db-session");
    resetLocalDbSessionForTests();
  });

  it("حفظ فاتورة آجل بيظهر في الرصيد فورًا", async () => {
    const { writeOfflineEntry } = await import("./offline-cache");
    await writeOfflineEntry(UID, "customers", { data: [{ id: "c1", name: "عميل", opening_balance: 0 }], savedAt: Date.now() } as never);
    await getSession();
    expect(await balanceOf("customer:c1")).toBe(0);

    await writeOfflineEntry(UID, "invoice:i1", { data: baseInvoice({ id: "i1", invoice_type: "credit_sale", total: 700 }), savedAt: Date.now() } as never);
    await settle();
    expect(await balanceOf("customer:c1")).toBe(700);
  });

  it("تعديل فاتورة محفوظة بيغيّر الرصيد", async () => {
    const { writeOfflineEntry } = await import("./offline-cache");
    await writeOfflineEntry(UID, "customers", { data: [{ id: "c1", name: "عميل", opening_balance: 0 }], savedAt: Date.now() } as never);
    await getSession();
    await writeOfflineEntry(UID, "invoice:i1", { data: baseInvoice({ id: "i1", invoice_type: "credit_sale", total: 700 }), savedAt: Date.now() } as never);
    await settle();
    await writeOfflineEntry(UID, "invoice:i1", { data: baseInvoice({ id: "i1", invoice_type: "credit_sale", total: 500 }), savedAt: Date.now() } as never);
    await settle();
    expect(await balanceOf("customer:c1")).toBe(500);
  });

  it("حذف فاتورة بيرجّع الرصيد", async () => {
    const { writeOfflineEntry, removeOfflineEntry } = await import("./offline-cache");
    await writeOfflineEntry(UID, "customers", { data: [{ id: "c1", name: "عميل", opening_balance: 0 }], savedAt: Date.now() } as never);
    await getSession();
    await writeOfflineEntry(UID, "invoice:i1", { data: baseInvoice({ id: "i1", invoice_type: "credit_sale", total: 700 }), savedAt: Date.now() } as never);
    await settle();
    await removeOfflineEntry(UID, "invoice:i1");
    await settle();
    expect(await balanceOf("customer:c1")).toBe(0);
  });

  it("مرتجع بيع كاش أثره صفر على الرصيد", async () => {
    const { writeOfflineEntry } = await import("./offline-cache");
    await writeOfflineEntry(UID, "customers", { data: [{ id: "c1", name: "عميل", opening_balance: 0 }], savedAt: Date.now() } as never);
    await getSession();
    await writeOfflineEntry(
      UID,
      "invoice:i2",
      { data: baseInvoice({ id: "i2", invoice_type: "sale_return", number: "3002", total: 200, refund_cash: 200 }), savedAt: Date.now() } as never,
    );
    await settle();
    expect(await balanceOf("customer:c1")).toBe(0);
  });

  it("سند قبض بينزّل رصيد العميل", async () => {
    const { writeOfflineEntry } = await import("./offline-cache");
    await writeOfflineEntry(UID, "customers", { data: [{ id: "c1", name: "عميل", opening_balance: 0 }], savedAt: Date.now() } as never);
    await getSession();
    await writeOfflineEntry(UID, "invoice:i1", { data: baseInvoice({ id: "i1", invoice_type: "credit_sale", total: 700 }), savedAt: Date.now() } as never);
    await settle();
    await writeOfflineEntry(
      UID,
      "payments",
      { data: [{ id: "p1", party_id: "c1", party_type: "customer", direction: "in", amount: 200, method: "نقدي", paid_at: at, invoice_id: null }], savedAt: Date.now() } as never,
    );
    await settle();
    expect(await balanceOf("customer:c1")).toBe(500);
  });

  it("سند صرف بينزّل رصيد المورد", async () => {
    const { writeOfflineEntry } = await import("./offline-cache");
    await writeOfflineEntry(UID, "suppliers", { data: [{ id: "s1", name: "مورد", opening_balance: 0 }], savedAt: Date.now() } as never);
    await getSession();
    await writeOfflineEntry(
      UID,
      "invoice:i3",
      { data: baseInvoice({ id: "i3", invoice_type: "purchase", number: "3003", party_id: "s1", total: 750 }), savedAt: Date.now() } as never,
    );
    await settle();
    expect(await balanceOf("supplier:s1")).toBe(750);
    await writeOfflineEntry(
      UID,
      "payments",
      { data: [{ id: "p2", party_id: "s1", party_type: "supplier", direction: "out", amount: 300, method: "نقدي", paid_at: at, invoice_id: null }], savedAt: Date.now() } as never,
    );
    await settle();
    expect(await balanceOf("supplier:s1")).toBe(450);
  });

  it("حذف سند بيرجّع الرصيد", async () => {
    const { writeOfflineEntry } = await import("./offline-cache");
    await writeOfflineEntry(UID, "customers", { data: [{ id: "c1", name: "عميل", opening_balance: 0 }], savedAt: Date.now() } as never);
    await getSession();
    await writeOfflineEntry(UID, "invoice:i1", { data: baseInvoice({ id: "i1", invoice_type: "credit_sale", total: 700 }), savedAt: Date.now() } as never);
    await settle();
    const voucher = { id: "p1", party_id: "c1", party_type: "customer", direction: "in", amount: 200, method: "نقدي", paid_at: at, invoice_id: null };
    await writeOfflineEntry(UID, "payments", { data: [voucher], savedAt: Date.now() } as never);
    await settle();
    expect(await balanceOf("customer:c1")).toBe(500);
    /**
     * **الحذف من مسار الشاشة نفسه** (٢٩ ديسمبر ٢٠٢٦، بند ٥ في ٤.٢٢): الاختبار كان بيكتب قايمة
     * `payments` فاضية ويقول «الحذف خلص» — وده مش اللي الشاشة بتعمله. الشاشة بتنادي
     * `writeOrQueue({op:"payment_delete"})` وبعدها `notePaymentDeleted` بالمعرّف، والقاعدة بتشيل
     * السند بالمعرّف (`local-db-session.ts:250`). الاختبار القديم كان بيمشي على مسار القص، والمسار
     * الحقيقي ما كانش مقيس: لو الإشارة بالمعرّف ما وصلتش، السند يفضل في القاعدة والرصيد يفضل ٥٠٠
     * بعد ما الشاشة تقول «تم حذف السند».
     */
    const { writeOrQueue } = await import("./write-queue");
    const { notePaymentDeleted } = await import("./db-write-through");
    const { setLocalOnly } = await import("./local-only");
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ refresh_token: "r", user: { id: UID } }));
    setLocalOnly(true);
    try {
      const outcome = await writeOrQueue({ op: "payment_delete", args: { id: "p1" } });
      expect(["saved", "queued"]).toContain(outcome);
      notePaymentDeleted(UID, "p1");
    } finally {
      setLocalOnly(false);
    }
    await settle();
    expect(await balanceOf("customer:c1")).toBe(700);
  });
});

/** القاعدة بتبني في الخلفية؛ بنستنى البناء يخلص زي الشاشة ما بتعمل. */
async function getSession() {
  const { getLocalDbSession } = await import("./local-db-session");
  await getLocalDbSession(UID).client();
}

/** الكتابة على القاعدة بتتنفذ في الخلفية (void) — بنسيبها دورة. */
async function settle() {
  await new Promise((r) => setTimeout(r, 60));
}
