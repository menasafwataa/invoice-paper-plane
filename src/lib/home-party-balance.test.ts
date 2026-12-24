import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { displayedBalance } from "./accounting";
import { applyQueuedPartyWrites, partyBalanceMapOf, pendingInvoiceParties } from "./pending";
import type { QueuedWrite } from "./offline-queue";
import type { Invoice, Party } from "./types";
import { stripComments } from "@/test/strip-comments";

/**
 * **كارت «مستحقات العملاء» في الرئيسية = قايمة العملاء، رقم واحد** (٢٤ ديسمبر ٢٠٢٦، عيب ٣١٤).
 *
 * العميل اللي بيتكتب من شاشة الفاتورة بيتعمل **عملية في الطابور** (`op: "party"`)، مش صف في قايمة
 * القاعدة، والفاتورة بتشيل `party_id` بمعرّف العملية (`clientId`). شاشة العملاء بتقرا صفوف القاعدة
 * **+ الطابور** فبتشوف الحساب ورصيده، والرئيسية كانت بتلف على صفوف القاعدة بس — فالكارت كان يقول
 * **0** والقايمة تقول ٢٠ لنفس الحساب.
 *
 * الحالة اللي اتقاست على الباندل المنشور: فاتورة نقدية ٣٠ مدفوع منها ١٠ محفوظة على الجهاز، والعميل
 * لسه في الطابور (مفيش صف في القاعدة).
 */
const newCustomer = "new-1";

const partyWrite: QueuedWrite = {
  op: "party",
  args: { kind: "customers", id: null, payload: { name: "عميل جديد", phone: null, address: null, opening_balance: 0 } },
  qid: "W-new-1",
  clientId: newCustomer,
  createdAt: 1700000000000,
  attempts: 0,
} as unknown as QueuedWrite;

const cashSale = {
  id: "A1",
  invoice_type: "cash_sale",
  party_id: newCustomer,
  party_name: "عميل جديد",
  subtotal: 30,
  discount: 0,
  total: 30,
  paid_amount: 10,
  created_at: "2026-12-24T01:00:00+02:00",
  invoice_items: [],
} as unknown as Invoice;

const creditSale = {
  id: "A2",
  invoice_type: "credit_sale",
  party_id: "c1",
  party_name: "قديم",
  subtotal: 15,
  discount: 0,
  total: 15,
  paid_amount: 0,
  created_at: "2026-12-24T01:00:00+02:00",
  invoice_items: [],
} as unknown as Invoice;

const knownCustomer = {
  id: "c1",
  name: "قديم",
  phone: null,
  address: null,
  opening_balance: 0,
  created_at: "2026-12-01T00:00:00.000Z",
} as Party;

const build = (invoices: Invoice[], customers: Party[], writes: QueuedWrite[]) =>
  partyBalanceMapOf({
    server: undefined as never,
    serverInvoices: invoices,
    serverPayments: [],
    customers,
    suppliers: [],
    counts: null,
    queue: [],
    writes,
  });

/** اللي شاشة العملاء بتقراه: صفوف القاعدة + الطرفين اللي لسه في الطابور. */
const customersScreenRows = (server: Party[], writes: QueuedWrite[]): Party[] => [
  ...pendingInvoiceParties([], server, "customers"),
  ...applyQueuedPartyWrites(server, writes, "customers"),
];

const total = (rows: Party[], balMap: ReturnType<typeof build>) =>
  rows.reduce((sum, p) => sum + displayedBalance(balMap, "customer", p.id, Number(p.opening_balance) || 0, undefined), 0);

describe("مستحقات العملاء في الرئيسية = قايمة العملاء", () => {
  it("عميل لسه في الطابور: القايمة تقرا ٢٠ والرئيسية تقرا نفس الرقم", () => {
    const balMap = build([cashSale], [], [partyWrite]);
    const rows = customersScreenRows([], [partyWrite]);
    expect(rows.map((p) => p.name)).toEqual(["عميل جديد"]);
    // الفاتورة ٣٠ والمدفوع ١٠ ⇒ المستحق ٢٠
    expect(total(rows, balMap)).toBe(20);
  });

  it("صفوف القاعدة لوحدها مش مصدر الرقم: العميل مش فيها فالكارت بيطلع ٠", () => {
    // ده بالحرف اللي كانت الرئيسية بتعمله قبل الإصلاح — والاختبار بيقفل الباب على رجوعه.
    const balMap = build([cashSale], [], [partyWrite]);
    expect(total([], balMap)).toBe(0);
    expect(total(customersScreenRows([], [partyWrite]), balMap)).toBe(20);
  });

  it("عميل على القاعدة + عميل في الطابور: الرقم بيجمع الاتنين", () => {
    const balMap = build([cashSale, creditSale], [knownCustomer], [partyWrite]);
    const rows = customersScreenRows([knownCustomer], [partyWrite]);
    expect(rows).toHaveLength(2);
    expect(total(rows, balMap)).toBe(35);
  });
});

describe("الرئيسية بتقرا من نفس مصدر شاشة العملاء", () => {
  it("الشاشة بتستخدم القايمة اللي فيها الطابور، مش صفوف القاعدة لوحدها", () => {
    const src = stripComments(readFileSync(resolve(__dirname, "../routes/_authenticated/index.tsx"), "utf8"));
    expect(src).toContain('usePartiesWithPendingLoose("customers")');
    expect(src).toContain('usePartiesWithPendingLoose("suppliers")');
    // الصفوف لوحدها هي اللي كانت بتخلي الكارت يقول ٠
    expect(src).not.toMatch(/useQuery\(partiesQuery\("customers"\)\)/);
    expect(src).not.toMatch(/useQuery\(partiesQuery\("suppliers"\)\)/);
  });
});
