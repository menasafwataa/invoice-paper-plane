import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * الطابور ما يتعلّقش: مستند واحد ما يوقفش الباقي، والصورة ترفع بره الدورة، والرفض له وقت.
 *
 * السبب اللي خلّى ٧ مستندات تقعد في طابور مينا ليلة كاملة والنت شغال (16 ديسمبر 2026):
 * أ) المستند اللي بيخلص مهلته (٦٠ ثانية) كان بيتقري «الشبكة فاصلة» والدورة كلها تقف، فالباقي ما
 *    بيتجربش أبدًا. وكان السبب الأغلب صورة إيصال بترتفع جوه الدورة نفسها.
 * ب) طابور الحركات كان بيعيد كل ١٥ ثانية بلا أي تأخير.
 */
type Op = "ok" | "network" | "slow" | "refuse" | "temporary";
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
  // رفض مؤقت: مش صلاحية ومش شبكة — ده اللي بيفضل له backoff.
  if (b === "temporary") throw new Error("temporary server hiccup");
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
  /**
   * **الرفض الدائم ما بيتعادش** (٢٠ ديسمبر ٢٠٢٦): الحركة اللي السيرفر رفضها رفضًا مش هيتغيّر
   * (صلاحية · `NotAllowedError`) بتتعلّم `refused` و`stuck` ومعاها السبب، و`flushWrites` بتتخطاها.
   * التست القديم كان بيتوقع تصميم الـbackoff لكل رفض: `nextAttemptAt` في المستقبل، و`attempts` بتوصل
   * ٥ — وده اللي بقى غلط، لأنه كان معناه إعادة محاولة كل دقيقة على رفض مش هيتغيّر.
   */
  it("الرفض الدائم بيتعلّم refused وما بيتعادش لوحده", async () => {
    const { writeOrQueue } = await import("./write-queue");
    // الشبكة واقعة: الحركة تفضل في الطابور (المحاولة الخلفية بعد الحفظ بتفشل بالشبكة).
    behaviour = { payment: "network" };
    await writeOrQueue(pay as never);
    behaviour = { payment: "refuse" };
    await flushWrites("u1", () => true);
    const entry = readWrites("u1")[0]!;
    expect(entry.stuck).toBe(true);
    expect(String(entry.refused ?? "")).toMatch(/row-level security/);
    expect(entry.nextAttemptAt ?? 0).toBe(0);
    expect(entry.lastError).toBeTruthy();
    // وفي الوقت ده مش بيتعاد
    sent.length = 0;
    await flushWrites("u1", () => true);
    expect(sent).toEqual([]);
    // وbackoff الرفض المؤقت لسه زي ما هو
    expect(writeRetryDelayMs(1)).toBe(30_000);
    expect(writeRetryDelayMs(9)).toBe(10 * 60_000);
  }, 20_000);

  it("الرفض الدائم بيتسجّل من أول مرة، وما بيعدّيش ٥ محاولات", async () => {
    const { writeOrQueue } = await import("./write-queue");
    behaviour = { payment: "network" };
    await writeOrQueue(pay as never);
    behaviour = { payment: "refuse" };
    await flushWrites("u1", () => true);
    const entry = readWrites("u1")[0]!;
    expect(entry.attempts).toBe(1);
    expect(entry.stuck).toBe(true);
    expect(String(entry.refused ?? "")).toMatch(/row-level security/);
    // خمس دورات كمان: الرفض الدائم بيتخطى، فالعدّاد ما بيزيدش والسبب بيفضل مكتوب
    for (let i = 0; i < WRITE_MAX_ATTEMPTS; i++) await flushWrites("u1", () => true);
    const after = readWrites("u1")[0]!;
    expect(after.attempts).toBe(1);
    expect(after.stuck).toBe(true);
    expect(String(after.refused ?? "")).toMatch(/row-level security/);
  }, 20_000);

  /**
   * الرفض المؤقت (مش صلاحية، ومش شبكة) بيفضل له وقت: بيتأجل بـbackoff وبيوصل `stuck` بعد
   * `WRITE_MAX_ATTEMPTS` — ده المسار اللي التست القديم كان بيحرسه، ولسه موجود للرفض المؤقت.
   */
  it("الرفض المؤقت بيتأجل وبعد ٥ محاولات بيبقى stuck", async () => {
    const { writeOrQueue } = await import("./write-queue");
    behaviour = { payment: "network" };
    await writeOrQueue(pay as never);
    behaviour = { payment: "temporary" };
    for (let i = 0; i < WRITE_MAX_ATTEMPTS; i++) {
      const list = readWrites("u1").map((w) => ({ ...w, nextAttemptAt: 0 }));
      localStorage.setItem("owrites-v1:u1", JSON.stringify(list));
      await flushWrites("u1", () => true);
    }
    const entry = readWrites("u1")[0]!;
    expect(entry.refused).toBeFalsy();
    expect(entry.attempts).toBeGreaterThanOrEqual(WRITE_MAX_ATTEMPTS);
    expect(entry.stuck).toBe(true);
  }, 20_000);
});
