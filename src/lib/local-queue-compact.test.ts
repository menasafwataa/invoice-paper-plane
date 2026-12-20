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
  rememberLocalInvoice: vi.fn(async (_userId: string, row: { id?: string }) => {
    if (failFor && row?.id === failFor) throw new Error("device copy refused");
    if (row?.id) remembered.push(row.id);
  }),
}));

const { enqueueInvoice, readQueue } = await import("./offline-queue");
const { compactLocalQueue, COMPACT_BATCH } = await import("./local-queue-compact");
const { setLocalOnly } = await import("./local-only");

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
