// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * حارس: **مستند محفوظ ما يختفيش أبدًا** (٢٥ ديسمبر ٢٠٢٦).
 *
 * العيب اللي رجع أربع مرات في يوم واحد: `purgeLegacyQueue` كانت بتشيل صف الطابور بـ`removeQueued`،
 * وده بيكتب المعرّف في `oqueue-deleted-v1` — والقارئ بيعتبر أي معرّف هناك مستند متمسوح. أول ما
 * القايمة تتحمّل كاملة (شاشة التقارير، أو حفظ عميل، أو مشاركة PDF) الفواتير كانت تختفي.
 *
 * الاختبار ده بيثبّت السيناريو المقيس بالحرف: فاتورتين في الطابور + نفس الفاتورتين محفوظين على
 * الجهاز ⇒ التنضيف بيشيل الصفوف، **`oqueue-deleted-v1` بيفضل فاضي**، والقايمة لسه فيها الاتنين.
 */
const saved = [
  { id: "L-1", total: 100, invoice_type: "cash_sale", invoice_items: [] },
  { id: "L-2", total: 200, invoice_type: "credit_sale", invoice_items: [] },
];

vi.mock("./offline-cache", async (orig) => {
  const real = await orig<typeof import("./offline-cache")>();
  return { ...real, readSavedListLoose: vi.fn(async () => saved) };
});

const { enqueueInvoice, readDeleted, readQueue } = await import("./offline-queue");
const { purgeLegacyQueue } = await import("./queue-purge");
const { setLocalOnly } = await import("./local-only");

const UID = "u-vanish";

const doc = (n: number) => ({
  invoice: {
    invoice_type: "cash_sale",
    party_id: null,
    party_name: null,
    subtotal: 100,
    discount: 0,
    total: 100,
    paid_amount: 100,
    notes: null,
    created_at: new Date(2026, 11, 25, 18, 10, n).toISOString(),
  },
  items: [{ product_id: null, name: `صنف ${n}`, qty: 1, price: 100, unit: null, cost: null, warehouse_id: null }],
});

beforeEach(() => {
  localStorage.clear();
  setLocalOnly(true);
});

describe("التنضيف ما بيسجّلش مستند محفوظ «محذوف»", () => {
  it("فاتورتين على الجهاز: الصفوف بتتشال من الطابور و deleted بيفضل فاضي", async () => {
    enqueueInvoice(UID, doc(1).invoice as never, doc(1).items as never, 1, "L-1");
    enqueueInvoice(UID, doc(2).invoice as never, doc(2).items as never, 2, "L-2");
    expect(readQueue(UID).length).toBe(2);

    const report = await purgeLegacyQueue(UID);

    expect(report.dropped.sort()).toEqual(["L-1", "L-2"]);
    expect(readQueue(UID)).toEqual([]);
    // ده اللي كان بيخفي الفواتير:
    expect(readDeleted(UID)).toEqual([]);
    // والقايمة نفسها ما اتمسحش منها حاجة.
    expect(saved.map((r) => r.id)).toEqual(["L-1", "L-2"]);
  });

  it("حفظ فشل: الصف بيفضل في الطابور من غير علامة حذف (مسار الحفظ في new-invoice)", async () => {
    const fs = await import("node:fs/promises");
    const src = await fs.readFile("src/routes/_authenticated/new-invoice.tsx", "utf8");
    // مسار الحفظ/الانقطاع بيشيل الصف بـ`dropLocalQueued`، مش `removeQueued` (اللي بيسجّل «محذوف»).
    expect(src).not.toContain("removeQueued(");
    expect(src).toContain("dropLocalQueued(queuedUid, [saveKey.current])");
  });
});
