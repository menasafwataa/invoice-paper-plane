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

describe("مستند بيخلص مهلته ما يوقفش الطابور", () => {
  it("الأول بياخد وقته والتاني بيتبعت في نفس الدورة", async () => {
    // مهلة المستند في الطابور قصيرة في الاختبار، والقصد هو الترتيب مش الرقم.
    expect(FLUSH_ENTRY_WAIT_MS).toBe(60_000);
    const { writeOrQueue } = await import("./write-queue");
    // الشبكة واقعة عشان الحركتين يفضلوا في الطابور (المحاولة الخلفية بعد الحفظ بتفشل بالشبكة).
    behaviour = { payment: "network", advance: "network" };
    await writeOrQueue(pay as never);
    await writeOrQueue(adv as never);
    behaviour = { payment: "slow" };
    const r = await flushWrites("u1", () => true);
    // الدورة ما وقفتش: الحركة التانية اتبعتت.
    expect(r.sent).toBe(1);
    expect(sent).toEqual(["advance"]);
    // والحركة الأولى فضلت في الطابور بسببها مكتوب
    const left = readWrites("u1");
    expect(left).toHaveLength(1);
    expect(String(left[0]!.lastError ?? "")).toMatch(/مهلت/);
  }, 20_000);
});
