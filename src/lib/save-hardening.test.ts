import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **حارس الحفظ والجرد** (٢٧ ديسمبر ٢٠٢٦).
 *
 * أربع حوادث حقيقية من شغل مينا، كل واحدة ليها اختبار هنا:
 *
 * 1. صف في الطابور بلا معرّف مستخدم: `storedUserId() ?? ""` في شاشة كانت بتكتب الصف في
 *    `owrites-v1:` — مستند محفوظ في مفتاح محدش بيقراه، وبيختفي أول ما الشاشة تفتح تاني.
 * 2. جردة متطبّقة بتتكتب مرة واحدة: الاعتماد بيكتب صف الجردة وصف حركته، وصف الحركة كان بياخد
 *    `newId()` كل دوسة — فإعادة الاعتماد كانت بتكتب حركة تانية لنفس العدّ.
 * 3. مستند محذوف في الطابور ما بيرجعش: سند أو طلبية لسه ما اترفعتش، تمسح من شاشتها، وصف إنشائها
 *    يفضل في الطابور — فالدورة بتبعته بعدين والمستند يرجع.
 * 4. حارس `dropWrite` ما بيمنعش تنضيف صف مشروع: الشيل المسموح بقى بيقول سببه، والشيل الساكت لسه
 *    ممنوع — عشان ما يتكرّرش الحادث اللي الحارس اتحط عشانه (سند اختفى بعد ٤٠ دقيقة).
 *
 * الوضع هنا **محلي** (`mayPush()` بترجع false) لأنه وضع مينا: مفيش سيرفر يفضّي الطابور، فالصفوف
 * اللي بتتكتب هي اللي على الجهاز.
 */

vi.mock("./local-only", () => ({
  mayPush: () => false,
  isLocalOnly: () => true,
}));

vi.mock("./data", () => ({
  savePayment: async () => undefined,
  saveExpense: async () => undefined,
  addAdvance: async () => undefined,
  saveQuotation: async () => undefined,
  upsertProduct: async () => undefined,
  setProductStopped: async () => undefined,
  setProductQty: async () => undefined,
  stockCountLanded: async () => false,
  saveStockMovement: async () => undefined,
  updatePayment: async () => undefined,
  deleteRow: async () => undefined,
  NotAllowedError: class NotAllowedError extends Error {},
  upsertParty: async () => undefined,
  addVisit: async () => undefined,
  deleteInvoice: async () => undefined,
  updateExpense: async () => undefined,
  collectCheque: async () => undefined,
  returnCheque: async () => undefined,
  deleteCheque: async () => undefined,
  uploadReceipt: async () => undefined,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));

vi.mock("./offline-cache", async () => {
  const actual = await vi.importActual<typeof import("./offline-cache")>("./offline-cache");
  return {
    ...actual,
    lastUserId: async () => null,
    readOfflineEntry: vi.fn(async () => undefined),
    writeOfflineEntry: vi.fn(async () => undefined),
  };
});

import { readWrites, settleAppliedWrites, writeOrQueue, writeOrQueueAll, writeQueuedRows, type QueuedWrite } from "./write-queue";

const UID = "u-hardening";
const EMPTY_KEY = "owrites-v1:";

function session(userId: string | null): void {
  if (userId) localStorage.setItem("sb-local-auth-token", JSON.stringify({ user: { id: userId, role: "owner" }, local: true }));
  else localStorage.removeItem("sb-local-auth-token");
}

const payArgs = { party_type: "customer" as const, party_id: "c1", party_name: "ع", amount: 50, notes: null };
/**
 * **مصروف، مش سند** — وده مقصود: في الوضع المحلي السند بيتكتب في قايمة سندات الجهاز
 * (`rememberLocalPayment`) و`appliedLocally` بيبقى true، فالصف **ما بيدخلش الطابور أصلاً**. المصروف
 * مالوش كاتب محلي، فبيفضل في الطابور زي الأول — وده المسار اللي الاختبارات دي بتقيسه.
 */
const expenseArgs = { amount: 50, category: "نقل", notes: null, party_id: null };

type Batch = Parameters<typeof writeOrQueueAll>[0];

function stocktakeBatch(ids: string[]): Batch {
  return ids.flatMap((id) => [
    { op: "stock_count" as const, clientId: `count-${id}`, args: { id, qty: 3, base: 10, warehouseId: null } },
    { op: "stock_movement" as const, clientId: `log-count-${id}`, args: { product_id: id, qty_before: 10, qty_after: 3 } },
  ]) as unknown as Batch;
}

beforeEach(() => {
  localStorage.clear();
  session(UID);
});

describe("١) صف في الطابور بلا معرّف مستخدم", () => {
  it("ما بيتكتبش صف تحت مفتاح فاضي — والقراءة بترجّع فاضي", () => {
    const row = {
      op: "payment",
      args: payArgs,
      qid: "W-empty",
      clientId: "c-empty",
      createdAt: 1,
      attempts: 0,
    } as QueuedWrite;
    expect(writeQueuedRows("", [row])).toBe(false);
    expect(localStorage.getItem(EMPTY_KEY)).toBeNull();
    expect(readWrites("")).toEqual([]);
  });

  it("الحفظ من غير مستخدم على الجهاز بيرفض بدل ما يكتب في الفراغ", async () => {
    session(null);
    await expect(writeOrQueue({ op: "payment", args: payArgs })).rejects.toThrow(/no signed-in user/);
    await expect(writeOrQueueAll([{ op: "payment", args: payArgs }])).rejects.toThrow(/no signed-in user/);
    expect(localStorage.getItem(EMPTY_KEY)).toBeNull();
    expect(readWrites(UID)).toEqual([]);
  });

  it("الحفظ بمستخدم بيكتب في مفتاحه هو، مش في المفتاح الفاضي", async () => {
    await writeOrQueue({ op: "expense", args: expenseArgs } as unknown as Parameters<typeof writeOrQueue>[0]);
    expect(readWrites(UID)).toHaveLength(1);
    expect(localStorage.getItem(EMPTY_KEY)).toBeNull();
  });
});

describe("٢) جردة متطبّقة بتتكتب مرة واحدة", () => {
  it("الاعتماد التاني بنفس المعرّفات ما بيكتبش صفوف تانية", async () => {
    const batch = stocktakeBatch(["p1", "p2"]);
    await writeOrQueueAll(batch);
    const first = readWrites(UID);
    expect(first.filter((w) => w.op === "stock_count")).toHaveLength(2);
    expect(first.filter((w) => w.op === "stock_movement")).toHaveLength(2);
    // دوسة تانية (أو إعادة بعد فشل جزئي): نفس المعرّفات ⇒ مفيش صف جديد.
    await writeOrQueueAll(batch);
    const second = readWrites(UID);
    expect(second).toHaveLength(first.length);
    expect(second.filter((w) => w.op === "stock_movement")).toHaveLength(2);
  });

  it("الصفوف اللي اتطبّقت على الجهاز بتتعلّم applied مرة واحدة", async () => {
    const batch = stocktakeBatch(["p1"]);
    await writeOrQueueAll(batch);
    const ids = batch.map((r) => r.clientId);
    expect(settleAppliedWrites(UID, ids)).toBe(2);
    expect(readWrites(UID).every((w) => w.applied === true)).toBe(true);
    // النداء التاني idempotent: مفيش تغيير، ومفيش صف جديد.
    expect(settleAppliedWrites(UID, ids)).toBe(0);
    expect(readWrites(UID)).toHaveLength(2);
  });
});

describe("٣) مستند محذوف في الطابور ما بيرجعش", () => {
  it("طلبية لسه في الطابور: مسحها بيشيل صفها، ومفيش حاجة تتبعت بعدها", async () => {
    const payload = { customer_id: null, customer_name: "عميل", customer_phone: null, items: [], delivery_date: null, status: "open" as const, notes: null };
    const { dropPendingOrder } = await import("./pending");
    await writeOrQueue({ op: "order", args: { payload } } as unknown as Parameters<typeof writeOrQueue>[0]);
    const queued = readWrites(UID).find((w) => w.op === "order");
    expect(queued).toBeTruthy();
    const orderId = (queued as Extract<QueuedWrite, { op: "order" }>).args.id ?? queued!.clientId;
    expect(dropPendingOrder(UID, orderId)).toBe(true);
    expect(readWrites(UID).filter((w) => w.op === "order")).toHaveLength(0);
  });

  it("حذف سند لسه ما اترفعش بيشيل صف إنشائه، فالطابور ما بيرجّعهوش", async () => {
    await writeOrQueue({ op: "expense", clientId: "exp-1", args: expenseArgs } as unknown as Parameters<typeof writeOrQueue>[0]);
    expect(readWrites(UID).filter((w) => w.op === "expense")).toHaveLength(1);
    await writeOrQueue({ op: "expense_delete", args: { id: "exp-1" } });
    const after = readWrites(UID);
    expect(after.filter((w) => w.op === "expense")).toHaveLength(0);
    expect(after.filter((w) => w.op === "expense_delete")).toHaveLength(1);
  });
});

describe("٤) حارس dropWrite ما بيمنعش تنضيف صف مشروع", () => {
  it("صف لسه ما اترفعش: الشيل الساكت ممنوع، والشيل بسبب بيمشي", async () => {
    const { dropWrite } = await import("./write-queue");
    await writeOrQueue({ op: "expense", args: expenseArgs } as unknown as Parameters<typeof writeOrQueue>[0]);
    const row = readWrites(UID)[0]!;
    // شيل ساكت (مسار عايز يمسح شغل من غير ما يقول ليه): الحارس بيمنعه والصف بيفضل.
    expect(dropWrite(UID, row.qid)).toBe(false);
    expect(readWrites(UID)).toHaveLength(1);
    // تنضيف مشروع (المستخدم مسح المستند بنفسه): بيمشي.
    expect(dropWrite(UID, row.qid, "user-delete")).toBe(true);
    expect(readWrites(UID)).toHaveLength(0);
  });

  it("الصف المتطبّق بيتشال من غير سبب — مالوش لازمة في الطابور", async () => {
    const { dropWrite } = await import("./write-queue");
    await writeOrQueueAll(stocktakeBatch(["p1"]));
    const rows = readWrites(UID);
    settleAppliedWrites(UID, rows.map((r) => r.clientId));
    for (const row of readWrites(UID)) expect(dropWrite(UID, row.qid)).toBe(true);
    expect(readWrites(UID)).toHaveLength(0);
  });
});
