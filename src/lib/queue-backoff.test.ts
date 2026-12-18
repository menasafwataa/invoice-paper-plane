import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * الطابور ما يتعلّقش: مستند واحد ما يوقفش الباقي، والصورة ترفع بره الدورة، والرفض له وقت.
 *
 * السبب اللي خلّى ٧ مستندات تقعد في طابور مينا ليلة كاملة والنت شغال (16 ديسمبر 2026):
 * أ) المستند اللي بيخلص مهلته (٦٠ ثانية) كان بيتقري «الشبكة فاصلة» والدورة كلها تقف، فالباقي ما
 *    بيتجربش أبدًا. وكان السبب الأغلب صورة إيصال بترتفع جوه الدورة نفسها.
 * ب) طابور الحركات كان بيعيد كل ١٥ ثانية بلا أي تأخير.
 */
type Op = "ok" | "network" | "slow" | "refuse";
let behaviour: Record<string, Op> = {};
const sent: string[] = [];
const uploads: string[] = [];

const act = async (fn: string) => {
  const b = behaviour[fn] ?? "ok";
  if (b === "slow") {
    // أطول من مهلة المستند: withDeadline بيرجع null
    await new Promise((r) => setTimeout(r, 40));
    return null;
  }
  if (b === "network") throw new Error("Failed to fetch");
  if (b === "refuse") throw Object.assign(new Error("new row violates row-level security"), { code: "42501" });
  sent.push(fn);
  return { id: `srv-${fn}` };
};

vi.mock("./data", () => ({
  savePayment: async () => act("payment"),
  saveExpense: async (a: { id?: string }) => act("expense"),
  addAdvance: async () => act("advance"),
  saveQuotation: async () => act("quotation"),
  upsertProduct: async () => act("product"),
  setProductStopped: async () => act("product_stop"),
  setProductQty: async () => act("stock_count"),
  updatePayment: async () => act("payment_update"),
  deleteRow: async () => act("delete"),
  NotAllowedError: class NotAllowedError extends Error {},
  upsertParty: async () => act("party"),
  addVisit: async () => act("visit"),
  deleteInvoice: async () => act("invoice_delete"),
  updateExpense: async () => act("expense_update"),
  collectCheque: async () => act("cheque_collect"),
  returnCheque: async () => act("cheque_return"),
  deleteCheque: async () => act("cheque_delete"),
  uploadReceipt: async () => {
    const b = behaviour["receipt"] ?? "ok";
    if (b === "slow") {
      await new Promise((r) => setTimeout(r, 40));
      return null;
    }
    if (b === "network") throw new Error("Failed to fetch");
    uploads.push("receipt");
    return "u1/receipt.jpg";
  },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } }));
const receipt = { file: new Blob(["x"]) };
vi.mock("./receipt-store", () => ({
  getPendingReceipt: async () => receipt.file,
  dropPendingReceipt: async () => undefined,
  keepPendingReceipt: async () => undefined,
}));
vi.mock("./offline-cache", async () => {
  const actual = await vi.importActual<typeof import("./offline-cache")>("./offline-cache");
  return { ...actual, lastUserId: async () => "u1", readOfflineEntry: async () => [], writeOfflineEntry: async () => undefined };
});

import { FLUSH_ENTRY_WAIT_MS, readWrites, flushWrites, writeRetryDelayMs, WRITE_MAX_ATTEMPTS } from "./write-queue";

const clear = () => {
  localStorage.clear();
  sent.length = 0;
  uploads.length = 0;
  behaviour = {};
};
const pay = { op: "payment" as const, args: { party_type: "customer" as const, party_id: "c1", party_name: "ع", amount: 50, notes: null } };
const adv = { op: "advance" as const, args: { party_id: "c1", party_name: "ع", amount: 20, notes: null } };

beforeEach(clear);

describe("الرفض له وقت، وبعدها بيطلب تدخّل", () => {
  it("المستند المرفوض بيستنى بدل ما يسأل كل ١٥ ثانية", async () => {
    const { writeOrQueue } = await import("./write-queue");
    // الشبكة واقعة: الحركة تفضل في الطابور (المحاولة الخلفية بعد الحفظ بتفشل بالشبكة).
    behaviour = { payment: "network" };
    await writeOrQueue(pay as never);
    behaviour = { payment: "refuse" };
    await flushWrites("u1", () => true);
    const entry = readWrites("u1")[0]!;
    expect(entry.nextAttemptAt ?? 0).toBeGreaterThan(Date.now() - 1000);
    expect(entry.lastError).toBeTruthy();
    // وفي الوقت ده مش بيتعاد
    sent.length = 0;
    await flushWrites("u1", () => true);
    expect(sent).toEqual([]);
    expect(writeRetryDelayMs(1)).toBe(30_000);
    expect(writeRetryDelayMs(9)).toBe(10 * 60_000);
  }, 20_000);

  it("وبعد ٥ رفضات بقى stuck والسبب على المستند", async () => {
    const { writeOrQueue } = await import("./write-queue");
    behaviour = { payment: "network" };
    await writeOrQueue(pay as never);
    behaviour = { payment: "refuse" };
    for (let i = 0; i < WRITE_MAX_ATTEMPTS; i++) {
      // نتخطى وقت الانتظار اللي الطابور حاطه
      const list = readWrites("u1").map((w) => ({ ...w, nextAttemptAt: 0 }));
      localStorage.setItem("owrites-v1:u1", JSON.stringify(list));
      await flushWrites("u1", () => true);
    }
    const entry = readWrites("u1")[0]!;
    expect(entry.attempts).toBeGreaterThanOrEqual(WRITE_MAX_ATTEMPTS);
    expect(entry.stuck).toBe(true);
    expect(String(entry.lastError ?? "")).toMatch(/row-level security/);
  }, 20_000);
});
