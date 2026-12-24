import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { displayedBalance } from "./accounting";
import { applyQueuedPartyWrites, partyBalanceMapOf, pendingInvoiceParties } from "./pending";
import type { QueuedInvoice, QueuedWrite } from "./offline-queue";
import type { Party } from "./types";
import { stripComments } from "@/test/strip-comments";

/**
 * **كارت «مستحقات العملاء» في الرئيسية = قايمة العملاء، رقم واحد** (٢٤ ديسمبر ٢٠٢٦، عيب ٣١٤).
 *
 * العميل الجديد اللي بيتكتب من شاشة الفاتورة بيتعمل **عملية في الطابور** (`op: "party"`)، مش صف
 * في قايمة القاعدة، والفاتورة بتشيل `party_id` بمعرّف العملية (`clientId`). شاشة العملاء بتقرا
 * صفوف القاعدة **+ الطابور** فبتشوف الحساب ورصيده، والرئيسية كانت بتلف على صفوف القاعدة بس —
 * فالكارت كان يقول **0** والقايمة تقول ٢٠ لنفس الحساب.
 *
 * الاختبار بيبني الحالة اللي اتقاست على الباندل المنشور: عميل جديد من الفاتورة، فاتورة نقدية ٣٠
 * مدفوع منها ١٠، صفر صفوف في القاعدة.
 */
const partyWrite: QueuedWrite = {
  op: "party",
  args: { kind: "customers", id: null, payload: { name: "عميل جديد", phone: null, address: null, opening_balance: 0 } },
  qid: "W-new-1",
  clientId: "new-1",
  createdAt: 1700000000000,
  attempts: 0,
} as unknown as QueuedWrite;

const queuedSale = (): QueuedInvoice =>
  ({
    localId: "L1",
    createdAt: 1700000000000,
    attempts: 0,
    invoice: {
      invoice_type: "cash_sale",
      party_id: "new-1",
      party_name: "عميل جديد",
      subtotal: 30,
      discount: 0,
      total: 30,
      paid_amount: 10,
      notes: null,
      ref_invoice_id: null,
    },
    items: [{ product_id: "p1", product_name: "صنف", qty: 1, price: 30, unit: "قطعة", unit_factor: 1 }],
  }) as unknown as QueuedInvoice;

const queue = [queuedSale()];
const writes = [partyWrite];

const balMap = partyBalanceMapOf({
  server: undefined as never,
  serverInvoices: [],
  serverPayments: [],
  customers: [],
  suppliers: [],
  counts: null,
  queue,
  writes,
});

/** اللي شاشة العملاء بتقراه: صفوف القاعدة + الطرفين اللي لسه في الطابور. */
const customersScreenRows = (server: Party[]): Party[] => [
  ...pendingInvoiceParties(queue, server, "customers"),
  ...applyQueuedPartyWrites(server, writes, "customers"),
];

const total = (rows: Party[]) =>
  rows.reduce((sum, p) => sum + displayedBalance(balMap, "customer", p.id, p.opening_balance, undefined), 0);

describe("مستحقات العملاء في الرئيسية = قايمة العملاء", () => {
  it("عميل لسه في الطابور: القايمة تقرا ٢٠ والرئيسية تقرا نفس الرقم", () => {
    const rows = customersScreenRows([]);
    expect(rows.map((p) => p.name)).toEqual(["عميل جديد"]);
    // الفاتورة ٣٠ والمدفوع ١٠ ⇒ المستحق ٢٠
    expect(total(rows)).toBe(20);
  });

  it("صفوف القاعدة لوحدها مش مصدر الرقم: العميل مش فيها فالرقم بيطلع صفر", () => {
    // ده بالحرف اللي كانت الرئيسية بتعمله قبل الإصلاح — والاختبار بيقفل الباب على رجوعه.
    expect(total([])).toBe(0);
    expect(total(customersScreenRows([]))).toBe(20);
  });

  it("عميل على القاعدة + عميل في الطابور: الرقم بيجمع الاتنين", () => {
    const known = { id: "c1", name: "قديم", phone: null, address: null, opening_balance: 0, created_at: "2026-12-01T00:00:00.000Z" } as Party;
    const withBalance = partyBalanceMapOf({
      server: undefined as never,
      serverInvoices: [{ id: "A1", invoice_type: "credit_sale", party_id: "c1", total: 15, paid_amount: 0 } as never],
      serverPayments: [],
      customers: [known],
      suppliers: [],
      counts: null,
      queue,
      writes,
    });
    const rows = customersScreenRows([known]);
    const sum = rows.reduce((s, p) => s + displayedBalance(withBalance, "customer", p.id, p.opening_balance, undefined), 0);
    expect(sum).toBe(35);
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
