// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * حارس: الطابور المحلي ما يكبرش للأبد (٢٠ ديسمبر ٢٠٢٦).
 *
 * في الشركة ذات المستخدم الواحد مفيش إرسال، فكل فاتورة كانت بتفضل في طابور localStorage للأبد
 * (الفاتورة ٢٠ سطر ≈ ٤ كيلو، السعة ~٥ ميجا) لحد ما التخزين يتملى وكل حفظ محلي يفشل — «أدوس حفظ
 * ما حفظش». الحارس بيثبت: النقل لنسخة الجهاز بيحصل، والطابور بيفضى، والصف ما بيتمسحش لو الكتابة
 * فشلت.
 */

const remembered: string[] = [];
let failFor: string | null = null;

vi.mock("./invoice-cache", () => ({
  // القوايم بتتكتب فورًا بعد الصف (٢٥ ديسمبر ٢٠٢٦) — الاختبار بيعمل حساب للنداء ده.
  flushPendingLocalInvoices: vi.fn(async () => undefined),
  rememberLocalInvoice: vi.fn(async (_userId: string, row: { id?: string }) => {
    if (failFor && row?.id === failFor) throw new Error("device copy refused");
    if (row?.id) remembered.push(row.id);
  }),
}));

const { enqueueInvoice, readQueue } = await import("./offline-queue");
const { applyQueuedLocally, compactLocalQueue, COMPACT_BATCH } = await import("./local-queue-compact");
const { setLocalOnly } = await import("./local-only");
const { readDeleted } = await import("./offline-queue");

const UID = "user-compact";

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
    created_at: new Date(2026, 11, 20, 10, 0, n).toISOString(),
  },
  items: [
    {
      product_id: null,
      name: `صنف ${n}`,
      qty: 1,
      price: 100,
      unit: null,
      cost: null,
      warehouse_id: null,
    },
  ],
});

function seed(count: number) {
  for (let i = 0; i < count; i += 1) {
    const d = doc(i);
    enqueueInvoice(UID, d.invoice as never, d.items as never, Date.now() + i, `L-seed-${i}`);
  }
}

const queueSize = () => JSON.stringify(readQueue(UID)).length;
const localLeft = () => readQueue(UID).filter((q) => q.local).length;

describe("الطابور المحلي بيتفضّى", () => {
  beforeEach(() => {
    localStorage.clear();
    remembered.length = 0;
    failFor = null;
    setLocalOnly(true);
  });

  it("بينقل دفعة ٥٠ في المرة ويشيلها من الطابور", async () => {
    seed(120);
    expect(localLeft()).toBe(120);
    const moved = await compactLocalQueue(UID);
    expect(moved).toBe(COMPACT_BATCH);
    expect(localLeft()).toBe(70);
    expect(remembered).toHaveLength(COMPACT_BATCH);
  });

  it("بعد ١٢٠ مستند: الطابور فاضي والتخزين ما بقاش شايلهم", async () => {
    seed(120);
    for (let i = 0; i < 10; i += 1) {
      const moved = await compactLocalQueue(UID);
      if (!moved) break;
    }
    expect(localLeft()).toBe(0);
    expect(remembered).toHaveLength(120);
    // اللي فاضل في التخزين مش المستندات: الطابور بقى فاضي.
    expect(queueSize()).toBeLessThan(50);
  });

  it("الكتابة اللي فشلت ما بتشيلش الصف من الطابور", async () => {
    seed(3);
    failFor = "L-seed-0";
    const moved = await compactLocalQueue(UID);
    expect(moved).toBe(2);
    const left = readQueue(UID).filter((q) => q.local).map((q) => q.localId);
    expect(left).toEqual(["L-seed-0"]);
  });

  it("بره الوضع المحلي مفيش نقل (الصفوف لسه بتتبعت)", async () => {
    seed(3);
    setLocalOnly(false);
    await expect(compactLocalQueue(UID)).resolves.toBe(0);
    expect(localLeft()).toBe(3);
  });
});

/**
 * **الحفظ المحلي بيتطبّق على قاعدة الجهاز في نفس اللحظة** (٢٥ ديسمبر ٢٠٢٦).
 *
 * القياس اللي الحارس ده بيثبّته: فاتورة محفوظة في الوضع المحلي لازم تبقى موجودة في نسخة الجهاز
 * (اللي العدادات وملخص الرئيسية وصفحة الفاتورة بيقروا منها) بعد الحفظ فورًا — مش في الطابور بس.
 * وكمان: الصف بيتشال من الطابور **من غير** ما يتسجل في `oqueue-deleted-v1` (ده كان بيخفي المستند).
 */
describe("صف الطابور بيتطبّق على الجهاز فورًا", () => {
  beforeEach(() => {
    localStorage.clear();
    remembered.length = 0;
    failFor = null;
    setLocalOnly(true);
  });

  it("بيكتب نسخة الجهاز ويشيل الصف من غير علامة حذف", async () => {
    seed(1);
    const id = readQueue(UID)[0]?.localId ?? "";
    const ok = await applyQueuedLocally(UID, id);
    expect(ok).toBe(true);
    expect(remembered).toEqual([id]);
    expect(localLeft()).toBe(0);
    expect(readDeleted(UID)).not.toContain(id);
  });

  it("لو نسخة الجهاز فشلت، الصف بيفضل في الطابور", async () => {
    seed(1);
    const id = readQueue(UID)[0]?.localId ?? "";
    failFor = id;
    const ok = await applyQueuedLocally(UID, id);
    expect(ok).toBe(false);
    expect(localLeft()).toBe(1);
  });
});
