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
  pushNotification: async () => undefined,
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

describe("صورة الإيصال بترتفع بره الدورة", () => {
  it("صورة مش بترتفع ما تمنعش المصروف ولا اللي بعده", async () => {
    const { writeOrQueue } = await import("./write-queue");
    // الشبكة واقعة: الحركتين تفضلوا في الطابور (المحاولة الخلفية بعد الحفظ بتفشل بالشبكة).
    behaviour = { payment: "network", expense: "network" };
    await writeOrQueue({ op: "expense", args: { amount: 100, category: "نقل", notes: null, receipt_path: null, spent_at: "2026-12-16" }, receiptKey: "r1" } as never);
    await writeOrQueue(pay as never);
    behaviour = { receipt: "network" };
    const r = await flushWrites("u1", () => true);
    expect(r.sent).toBe(2);
    expect(sent).toEqual(["expense", "payment"]);
  }, 20_000);
});
