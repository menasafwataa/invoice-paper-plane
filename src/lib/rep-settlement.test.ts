import { describe, expect, it } from "vitest";
import {
  invoiceCash,
  paymentCash,
  settleReps,
  settlementFigure,
  settlementOf,
  settlementRows,
  settlementSide,
  type SettlementInput,
  NO_REP_ID,
} from "./rep-settlement";

/**
 * تسوية المندوب على الجهاز: نفس معادلة member_cash() على السيرفر، من غير أي طلب شبكة.
 * الاختبارات هنا بتقفل الأرقام اللي الشاشة بتطبعها، مش شكل الشاشة.
 */

const A = "member-a";
const B = "member-b";

const empty = (over: Partial<SettlementInput> = {}): SettlementInput => ({
  memberIds: [A, B],
  invoices: [],
  payments: [],
  expenses: [],
  advances: [],
  ...over,
});

describe("rep settlement", () => {
  it("gives a zero row for a member with no movement at all", () => {
    const rows = settleReps(empty());
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ memberId: A, custodyIn: 0, custodyBack: 0, difference: 0 });
    expect(settlementSide(rows[0]!.difference)).toBe("even");
  });

  it("مرتجع الشراء ينزل من «اللي صرفه» — ٤٥٠ شراء و١٥٠ مرتجع = ٣٠٠", () => {
    // قبل الإصلاح (٢٠ ديسمبر ٢٠٢٦) مفيش فرع `purchase_return` خالص: المندوب كان بيتطالب بالـ٤٥٠ كلها
    // والفلوس اللي رجعت لإيده مش محسوبة. نفس معادلة `accounting.ts`: cashPaid + refund_cash.
    const at = "2026-12-20T10:00:00.000Z";
    const rows = settleReps(
      empty({
        invoices: [
          { id: "p1", invoice_type: "purchase", total: 450, paid_amount: 450, created_at: at, created_by: A },
          {
            id: "r1",
            invoice_type: "purchase_return",
            total: 150,
            paid_amount: 0,
            refund_cash: 150,
            ref_invoice_id: "p1",
            created_at: at,
            created_by: A,
          },
        ],
      }),
    );
    const row = settlementOf(rows, A)!;
    // **فلوس بضاعة، مش مصروف** (٣٤٢): ٤٥٠ شراء − ١٥٠ مرتجع كاش = ٣٠٠ خرجت للمورد، والمصروفات صفر.
    expect(row.spent).toBe(0);
    expect(row.supplierPaid).toBe(300);
    expect(row.difference).toBe(-300);
  });

  // قرار مينا (١٨ ديسمبر ٢٠٢٦): **المرتجع ما بيخصمش من الكاش**؛ الفلوس اللي رجعت للعميل بتتحسب من
  // سند الصرف بس. قبل كده كان مرتجع بإشعار دائن بيتخصم (مفيش كاش خرج)، والمرتجع الكاش اللي له سند
  // كان بيتخصم مرتين.
  it("adds cash sales, collections and custody, and takes expenses out", () => {
    const rows = settleReps(
      empty({
        advances: [
          { member_id: A, kind: "give", amount: 1000, created_at: "2026-12-15T09:00:00+02:00" },
          { member_id: A, kind: "settle", amount: 400, created_at: "2026-12-16T09:00:00+02:00" },
        ],
        invoices: [
          // 300 paid on a cash sale
          { id: "cash-1", invoice_type: "cash_sale", paid_amount: 300, total: 300, created_at: "2026-12-15T10:00:00+02:00", created_by: A },
          // 200 paid on a credit sale, 800 on the account
          { invoice_type: "credit_sale", paid_amount: 200, total: 1000, created_at: "2026-12-15T11:00:00+02:00", created_by: A },
          // a return on that cash sale: the money that leaves the till is its payment voucher, not the
          // return itself — so this row must not move the rep's cash
          { id: "ret-1", invoice_type: "sale_return", paid_amount: 0, total: 50, created_at: "2026-12-15T12:00:00+02:00", created_by: A, ref_invoice_id: "cash-1" },
          // a purchase never touches the rep's cash
          { invoice_type: "purchase", paid_amount: 0, total: 5000, created_at: "2026-12-15T13:00:00+02:00", created_by: A },
        ],
        payments: [
          { party_type: "customer", amount: 150, created_at: "2026-12-15T14:00:00+02:00", created_by: A },
          // money that went back to the customer comes out of the cash
          { party_type: "customer", amount: 30, direction: "out", created_at: "2026-12-15T15:00:00+02:00", created_by: A },
          // كاش لمورد: خرج من إيد المندوب، فبيتحسب في «اللي صرفه» (كان مش محسوب خالص)
          { party_type: "supplier", amount: 999, created_at: "2026-12-15T16:00:00+02:00", created_by: A },
        ],
        expenses: [{ amount: 70, created_at: "2026-12-15T17:00:00+02:00", created_by: A }],
      }),
    );
    const a = settlementOf(rows, A)!;
    expect(a.custodyIn).toBe(1000);
    expect(a.custodyBack).toBe(400);
    expect(a.custodyOpen).toBe(600);
    // 300 + 200: المرتجع ٥٠ ما بيخصمش (السند هو اللي بيخصم، وهو محسوب في `collected`)
    expect(a.cashSales).toBe(500);
    /**
     * **التحصيل ١٥٠ مش ١٢٠، والصرف ١٠٠ مش ٧٠ — والفرق زي ما هو ١٥١** (٢٧ ديسمبر ٢٠٢٦).
     *
     * من ٢٣ ديسمبر القاعدة عند مينا إن كل رقم يبان باسمه: سند صرف العميل (٣٠ رجعت له) بيتحسب في
     * «اللي صرفه» مش بيتخصم من التحصيلات. المعادلة واحدة والنتيجة واحدة:
     * ٦٠٠ + ٥٠٠ + ١٥٠ − ١٠٠ − ٩٩٩ = ١٥١، ونفسها قبل التغيير: ٦٠٠ + ٥٠٠ + ١٢٠ − ٧٠ − ٩٩٩ = ١٥١.
     * القيمة القديمة (١٢٠) كانت على السلوك القديم، وده اللي التست بيثبّته دلوقتي.
     */
    expect(a.collected).toBe(150); // 150 داخل — الـ٣٠ رجعت للعميل فبقت في «اللي صرفه»
    // ٧٠ مصروفات + ٣٠ رجعت للعميل. الـ٩٩٩ اللي راحوا لمورد سطر لوحدهم (٣٤٢).
    expect(a.spent).toBe(100);
    expect(a.supplierPaid).toBe(999);
    // 600 + 500 + 120 − 1069
    expect(a.difference).toBe(151);
    expect(settlementFigure(a.difference)).toEqual({ side: "on", amount: 151 });
    // the other member keeps a clean zero row
    expect(settlementOf(rows, B)!.difference).toBe(0);
  });

  it("says the company owes the rep when he spent more than he holds", () => {
    const rows = settleReps(
      empty({
        memberIds: [A],
        advances: [{ member_id: A, kind: "give", amount: 100, created_at: "2026-12-15T09:00:00+02:00" }],
        expenses: [{ amount: 250, created_at: "2026-12-15T10:00:00+02:00", created_by: A }],
      }),
    );
    expect(rows[0]!.difference).toBe(-150);
    expect(settlementFigure(rows[0]!.difference)).toEqual({ side: "for", amount: 150 });
  });

  it("measures a day by the Cairo calendar, not UTC", () => {
    // 22:30 UTC on the 14th is 00:30 on the 15th in Cairo: it belongs to the 15th.
    const rows = settleReps(
      empty({
        memberIds: [A],
        day: "2026-12-15",
        invoices: [{ invoice_type: "cash_sale", paid_amount: 500, total: 500, created_at: "2026-12-14T22:30:00Z", created_by: A }],
      }),
    );
    expect(rows[0]!.cashSales).toBe(500);
    const other = settleReps(
      empty({
        memberIds: [A],
        day: "2026-12-14",
        invoices: [{ invoice_type: "cash_sale", paid_amount: 500, total: 500, created_at: "2026-12-14T22:30:00Z", created_by: A }],
      }),
    );
    expect(other[0]!.cashSales).toBe(0);
  });

  it("never puts a document with no owner on someone else's account", () => {
    const rows = settleReps(
      empty({
        memberIds: [A],
        invoices: [{ invoice_type: "cash_sale", paid_amount: 900, total: 900, created_at: "2026-12-15T10:00:00+02:00" }],
      }),
    );
    expect(rows[0]!.cashSales).toBe(0);
  });

  it("reads one document's cash the same way in every screen", () => {
    expect(invoiceCash({ invoice_type: "cash_sale", paid_amount: 120, total: 120, created_at: "" })).toBe(120);
    // المرتجع مابيخصمش من الكاش — لا كاش ولا آجل، ولا بإشعار دائن ولا بسند (قرار مينا ١٨ ديسمبر).
    // الفلوس اللي بتخرج بتتحسب من `paymentCash` على سند الصرف.
    expect(invoiceCash({ invoice_type: "sale_return", paid_amount: 0, total: 45, created_at: "" }, { invoice_type: "cash_sale", paid_amount: 0, total: 0, created_at: "" })).toBe(0);
    expect(invoiceCash({ invoice_type: "sale_return", paid_amount: 0, total: 45, created_at: "" }, { invoice_type: "credit_sale", paid_amount: 0, total: 0, created_at: "" })).toBe(0);
    expect(invoiceCash({ invoice_type: "sale_return", paid_amount: 0, total: 45, created_at: "" })).toBe(0);
    expect(invoiceCash({ invoice_type: "purchase_return", paid_amount: 0, total: 45, created_at: "" })).toBe(0);
    expect(paymentCash({ party_type: "customer", amount: 80, created_at: "" })).toBe(80);
    expect(paymentCash({ party_type: "customer", amount: 80, direction: "out", created_at: "" })).toBe(-80);
    expect(paymentCash({ party_type: "supplier", amount: 80, created_at: "" })).toBe(0);
  });

  it("writes the settlement sheet as four figures and a difference", () => {
    const rows = settleReps(
      empty({
        memberIds: [A],
        advances: [{ member_id: A, kind: "give", amount: 500, created_at: "2026-12-15T09:00:00+02:00" }],
        payments: [{ party_type: "customer", amount: 200, created_at: "2026-12-15T14:00:00+02:00", created_by: A }],
      }),
    );
    const sheet = settlementRows(
      rows[0]!,
      { custody: "custody", collected: "collected", spent: "spent", supplier: "supplier", returned: "returned", difference: "difference", on: "on him", for: "for him", even: "even" },
      (n) => `${n}`,
    );
    expect(sheet.map((r) => r[0])).toEqual(["custody", "collected", "spent", "supplier", "returned", "difference"]);
    expect(sheet[0]![1]).toBe("500");
    expect(sheet[1]![1]).toBe("200");
    expect(sheet[5]![1]).toBe("on him 700");
  });
});

describe("بدون مندوب", () => {
  it("فاتورة بلا مالك بتتحسب على صف «بدون مندوب»، مش بتختفي", () => {
    // القياس اللي كشف العيب: فاتورة مندوب ١٠٠ + فاتورة بلا مالك ٥٠٠ = نقدي الشركة ٦٠٠،
    // والتسوية كانت بتطلع ١٠٠ بس.
    const rows = settleReps({
      memberIds: ["rep-1"],
      day: null,
      invoices: [
        { id: "i1", created_by: "rep-1", invoice_type: "cash_sale", total: 100, paid_amount: 100, created_at: "2026-12-18T09:00:00Z" },
        { id: "i2", created_by: null, invoice_type: "cash_sale", total: 500, paid_amount: 500, created_at: "2026-12-18T10:00:00Z" },
      ] as never,
      payments: [],
      expenses: [],
      advances: [],
    });
    const rep = rows.find((r) => r.memberId === "rep-1");
    const orphan = rows.find((r) => r.memberId === NO_REP_ID);
    expect(rep?.cashSales).toBe(100);
    expect(orphan?.cashSales).toBe(500);
    expect((rep?.cashSales ?? 0) + (orphan?.cashSales ?? 0)).toBe(600);
  });

  it("مفيش صف «بدون مندوب» لما مفيش حركة بلا مالك", () => {
    const rows = settleReps({ memberIds: ["rep-1"], day: null, invoices: [], payments: [], expenses: [], advances: [] } as never);
    expect(rows.some((r) => r.memberId === NO_REP_ID)).toBe(false);
  });
});

describe("قفل اليوم تراكمي", () => {
  it("مندوب اتسلّم ١٠٠٠ يوم ١٥ وحصّل ٥٠٠ يوم ١٦ — قفل ١٦ بيقول ١٥٠٠", () => {
    const input = empty({
      memberIds: [A],
      advances: [{ member_id: A, kind: "give", amount: 1000, created_at: "2026-12-15T09:00:00+02:00" }],
      payments: [{ party_type: "customer", amount: 500, created_at: "2026-12-16T10:00:00+02:00", created_by: A }],
    });
    const dayOnly = settlementOf(settleReps({ ...input, day: "2026-12-16" }), A)!;
    const upTo = settlementOf(settleReps({ ...input, day: "2026-12-16", upToDay: true }), A)!;
    // حركة اليوم لوحده
    expect(dayOnly.difference).toBe(500);
    // الكاش اللي في إيده فعلاً لحد آخر يوم ١٦
    expect(upTo.difference).toBe(1500);
  });
});

/**
 * **مرتجع بيع كاش بيخرج من الخزنة** (٢٤ ديسمبر ٢٠٢٦، ٣٤٥): من غير فاتورة أصل، الكاش هو إجمالي
 * المرتجع. قبل الإصلاح الخزنة كانت تفضل صفر والعميل حسابه بيتخصم.
 */
describe("مرتجع بيع كاش على الجهاز", () => {
  it("بيتخصم من التحصيل حتى لو مش مربوط بفاتورة أصل", () => {
    const rows = settleReps(
      empty({
        advances: [{ member_id: A, kind: "give", amount: 100, created_at: "2026-12-15T09:00:00+02:00" }],
        invoices: [
          { id: "ret-1", invoice_type: "sale_return", total: 23, paid_amount: 0, refund_kind: "cash", refund_cash: 23, created_at: "2026-12-15T12:00:00+02:00", created_by: A } as never,
        ],
        payments: [],
        expenses: [],
      }),
    );
    const a = settlementOf(rows, A)!;
    // الكاش اللي رجع للعميل بقى في «اللي رجّعه» باسمه (٢٧ ديسمبر ٢٠٢٦)، مش سالب في التحصيلات.
    // الفرق زي ما هو: ١٠٠ − ٢٣ = ٧٧.
    expect(a.collected).toBe(0);
    expect(a.returned).toBe(23);
    expect(a.difference).toBe(77);
  });
});
