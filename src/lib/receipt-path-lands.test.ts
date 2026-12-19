import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **صورة إيصال المصروف لازم توصل المصروف** (عيب ٧٩/٨٣، ١٩ ديسمبر ٢٠٢٦).
 *
 * الصورة بتتحفظ على الجهاز أول حاجة، ودورة الإرسال بترفعها وتكتب مسارها على سجل الطابور **قبل**
 * ما تبدأ تتنفّذ المستندات. الدورة كانت بتلف على لقطة الطابور اللي اتقرت **قبل** الرفع، فالمصروف
 * بيتحفظ بـ`receipt_path: null` بعد ما الصورة اترفعت والنسخة المحلية منها اتمسحت — الصورة تفضل في
 * المخزن ومحدش شايفها، والمستخدم فاكر إنه رفقها.
 *
 * التست ده بيقيس اللي المستخدم بيشوفه: المصروف اللي وصل السيرفر شايل مسار الصورة.
 */

const saved: Array<Record<string, unknown>> = [];
const updates: Array<{ id: string; patch: Record<string, unknown> }> = [];
const dropped: string[] = [];
let photoOnDevice = true;

vi.mock("./data", () => ({
  pushNotification: async () => undefined,
  saveExpense: async (e: Record<string, unknown>) => {
    saved.push(e);
    return { id: String(e["id"] ?? "srv-1") };
  },
  updateExpense: async (id: string, patch: Record<string, unknown>) => {
    updates.push({ id, patch });
    return undefined;
  },
  uploadReceipt: async () => "u1/receipt.jpg",
  NotAllowedError: class NotAllowedError extends Error {},
  savePayment: async () => undefined,
  addAdvance: async () => undefined,
  saveQuotation: async () => undefined,
  upsertProduct: async () => undefined,
  setProductStopped: async () => undefined,
  setProductQty: async () => undefined,
  updatePayment: async () => undefined,
  deleteRow: async () => undefined,
  upsertParty: async () => undefined,
  addVisit: async () => undefined,
  deleteInvoice: async () => undefined,
  collectCheque: async () => undefined,
  returnCheque: async () => undefined,
  deleteCheque: async () => undefined,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } },
}));

vi.mock("./receipt-store", () => ({
  getPendingReceipt: async () => (photoOnDevice ? new Blob(["x"]) : undefined),
  dropPendingReceipt: async (k: string) => {
    dropped.push(k);
    photoOnDevice = false;
  },
  keepPendingReceipt: async () => undefined,
}));

vi.mock("./offline-cache", async () => {
  const actual = await vi.importActual<typeof import("./offline-cache")>("./offline-cache");
  return { ...actual, lastUserId: async () => "u1", readOfflineEntry: async () => [], writeOfflineEntry: async () => undefined };
});

import { flushWrites, readWrites } from "./write-queue";

beforeEach(() => {
  localStorage.clear();
  saved.length = 0;
  updates.length = 0;
  dropped.length = 0;
  photoOnDevice = true;
});

describe("مسار صورة الإيصال على المصروف", () => {
  it("الصورة المرفوعة في نفس الدورة بتربط بالمصروف، والمصروف ما يتكررش", async () => {
    const { writeOrQueue } = await import("./write-queue");
    await writeOrQueue({
      op: "expense",
      args: { description: "مغسلة", category: "نقل", amount: 100, receipt_path: null },
      receiptKey: "r1",
    } as never);

    // الحركة على الجهاز ومسجّلة في الطابور قبل أي كلام مع السيرفر.
    expect(readWrites("u1")).toHaveLength(1);
    expect(dropped).toHaveLength(0);

    await flushWrites("u1", () => true);

    // الصورة اترفعت مرة، والمصروف اتحفظ ومعاه مسارها.
    expect(dropped).toEqual(["r1"]);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.["receipt_path"]).toBe("u1/receipt.jpg");
    // مفيش حركة تعديل زايدة في الطابور: المسار وصل مع المصروف نفسه.
    expect(readWrites("u1")).toHaveLength(0);
    expect(updates).toHaveLength(0);
  });

  it("الصورة اللي مش على الجهاز ما بتضيّعش المصروف ولا بتحط مسار كدّاب", async () => {
    const { writeOrQueue } = await import("./write-queue");
    photoOnDevice = false;
    await writeOrQueue({
      op: "expense",
      args: { description: "مغسلة", category: "نقل", amount: 100, receipt_path: null },
      receiptKey: "r2",
    } as never);

    await flushWrites("u1", () => true);

    // المصروف بيتحفظ، ومن غير مسار — مفيش مسار لصورة مش موجودة.
    expect(saved).toHaveLength(1);
    expect(saved[0]?.["receipt_path"]).toBeNull();
    expect(dropped).toHaveLength(0);
  });
});
