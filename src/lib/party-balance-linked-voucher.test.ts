import { describe, expect, it } from "vitest";
import { statementRows } from "./accounting";
import { emptyBackfillState, runBackfill } from "./balance-backfill";
import { partyBalanceMapOf } from "./pending";

/**
 * **القايمة = الكشف** (٣٠ ديسمبر ٢٠٢٦): المورد محمود عليان ١١٦٬٣٥٣٫٦٤ في القايمة و١١٧٬٤٣٨ في كشفه،
 * والعميل اسلام سوبر ماركت الاسراء ٢٬٢١٠ «له» في القايمة و٠ في كشفه — الاتجاهين.
 *
 * سببان في الكود: (١) الكشف بيسند السند لطرف فاتورته حتى لو `party_id` فاضي (`belongsHere`)،
 * والقايمة كانت بتعمله `continue`. (٢) نسخة السند على الجهاز ونسخة الطابور (والسيرفر) بمعرّفات
 * مختلفة، والحارس كان بالـid ⇒ السند يتحسب مرتين.
 */

const supplier = { id: "s1", name: "مورد", party_type: "supplier" } as never;
const customer = { id: "c1", name: "عميل", party_type: "customer" } as never;
const purchase = {
  id: "inv1",
  party_id: "s1",
  party_type: "supplier",
  invoice_type: "purchase",
  total: 1000,
  paid_amount: 0,
  number: "PU-1",
  created_at: "2026-12-01T10:00:00.000Z",
} as never;

const voucher = (over: Record<string, unknown>) =>
  ({
    id: "p1",
    number: "S-1",
    amount: 250,
    direction: "out",
    party_type: "supplier",
    party_id: "s1",
    invoice_id: null,
    created_at: "2026-12-02T10:00:00.000Z",
    ...over,
  }) as never;

type Opts = { invoices?: never[]; payments?: never[]; local?: never[]; parties?: never[]; customers?: never[] };

const listBalance = (opts: Opts = {}) => {
  const out = partyBalanceMapOf({
    server: undefined,
    serverInvoices: opts.invoices ?? [purchase],
    serverPayments: opts.payments ?? [],
    customers: opts.customers ?? [],
    suppliers: opts.parties ?? [supplier],
    counts: null,
    queue: [],
    writes: [],
    localPayments: opts.local ?? [],
    openings: new Map(),
    dbBalances: null,
  } as never);
  return out?.map.get("supplier:s1") ?? null;
};

/** رصيد الكشف النهائي — نفس اللي الشاشة بتطبعه تحت آخر سطر. */
const statementBalance = (payments: never[]) => {
  const rows = statementRows("s1", 0, [purchase], payments, "supplier" as never, []);
  return rows.length ? rows[rows.length - 1]!.balance : 0;
};

describe("السند المربوط بفاتورة المورد", () => {
  it("party_id فاضي + فاتورة موجودة ⇒ القايمة = الكشف", () => {
    const p = voucher({ party_id: null, invoice_id: "inv1" });
    expect(statementBalance([p])).toBe(750);
    expect(listBalance({ payments: [p] })).toBe(750);
  });

  it("party_id موجود ⇒ القايمة = الكشف", () => {
    const p = voucher({});
    expect(statementBalance([p])).toBe(750);
    expect(listBalance({ payments: [p] })).toBe(750);
  });

  it("سند على الجهاز لسه ما اتزامنش ⇒ داخل في الاتنين", () => {
    const p = voucher({ party_id: null, invoice_id: "inv1" });
    expect(listBalance({ payments: [], local: [p] })).toBe(750);
  });

  it("سند بلا طرف وبلا فاتورة ⇒ مش بيتحسب في حاجة", () => {
    const p = voucher({ party_id: null, invoice_id: null });
    expect(statementBalance([p])).toBe(1000);
    expect(listBalance({ payments: [p] })).toBe(1000);
  });

  it("نفس السند بمعرّفين (السيرفر + الجهاز) ⇒ يتحسب مرة واحدة", () => {
    const onServer = voucher({ id: "p1", amount: 200 });
    const onDevice = voucher({ id: "p1-device", amount: 200 });
    expect(listBalance({ payments: [onServer], local: [onDevice] })).toBe(800);
  });

  it("سند قبض بيقلّل مديونية العميل", () => {
    const receipt = voucher({ id: "r1", number: "RC-1", amount: 300, direction: "in", party_type: "customer", party_id: "c1" });
    const out = partyBalanceMapOf({
      server: undefined,
      serverInvoices: [],
      serverPayments: [receipt],
      customers: [customer],
      suppliers: [],
      counts: null,
      queue: [],
      writes: [],
      localPayments: [],
      openings: new Map(),
      dbBalances: null,
    } as never);
    expect(out?.map.get("customer:c1")).toBe(-300);
  });

  it("طرف عنده مستند مزامن ومحلي ⇒ القايمة = مجموع حركاته", () => {
    const synced = voucher({ id: "p1", number: "S-1", amount: 200 });
    const local = voucher({ id: "p2", number: "S-2", amount: 300, party_id: null, invoice_id: "inv1" });
    expect(listBalance({ payments: [synced], local: [local] })).toBe(500);
    expect(statementBalance([synced, local])).toBe(500);
  });
});

/**
 * **الترحيل بيكتب الرصيد المخزّن بنفس القاعدة** (٣٠ ديسمبر ٢٠٢٦): لو السند المربوط وقع هنا، الرقم
 * القديم بيفضل ناقص في المخزّن حتى بعد ما القايمة والكشف اتصلحوا.
 */
const backfillWith = async (voucher: never) => {
  const balances = new Map<string, number>();
  const rows = new Map<string, { balance_block?: { current?: number; remaining?: number } }>();
  const done = await runBackfill({
    invoices: [purchase],
    payments: [voucher],
    opening: new Map([["s1", 0]]),
    writeInvoice: async (row: never) => {
      rows.set((row as { id: string }).id, row as never);
    },
    writeBalance: (id: string, balance: number) => balances.set(id, balance),
    state: emptyBackfillState(),
    saveState: () => undefined,
    chunk: 200,
    yieldToUi: async () => undefined,
    cancelled: () => false,
  } as never);
  return { done, balances, rows };
};

describe("الترحيل: الرصيد المخزّن", () => {
  it("سند مربوط بفاتورة وparty_id فاضي ⇒ داخل في رصيد طرفه (٧٥٠)", async () => {
    const h = await backfillWith(voucher({ party_id: null, invoice_id: "inv1" }));
    expect(h.done.done).toBe(true);
    expect(h.balances.get("s1")).toBe(750);
    expect(h.rows.get("inv1")?.balance_block?.remaining).toBe(750);
  });

  it("نفس السند وparty_id موجود ⇒ نفس الرقم بالحرف (ما اتغيّرش)", async () => {
    const h = await backfillWith(voucher({ party_id: "s1", invoice_id: null }));
    expect(h.done.done).toBe(true);
    // نفس الرقم: ٧٥٠ في الحالتين — الفرق الوحيد إن المربوط بيتخصم جوه الفاتورة (paid) والحر ده بعده.
    expect(h.balances.get("s1")).toBe(750);
    expect(h.rows.get("inv1")?.balance_block?.remaining).toBe(750);
  });

  it("سند بلا طرف وبلا فاتورة ⇒ ما بيدخلش في رصيد حد", async () => {
    const h = await backfillWith(voucher({ party_id: null, invoice_id: null }));
    expect(h.done.done).toBe(true);
    expect(h.balances.get("s1")).toBe(1000);
  });
});
