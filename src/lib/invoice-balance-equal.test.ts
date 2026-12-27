import { describe, expect, it } from "vitest";
import { invoiceBalance } from "./accounting";
import { mergeById } from "./party-merge";
import type { Invoice, Payment } from "./types";

/**
 * **شرط الدخول لتقليل قراءة السندات في شاشة الفاتورة** (٢٧ ديسمبر ٢٠٢٦): رصيد الطرف من مسار
 * «سندات الطرف» لازم يطابق مسار «كل السندات ثم تصفية بالطرف» بالحرف. البيانات فيها الحالات الحافة
 * اللي بتغيّر رقم في صمت: صف بلا معرّف · مستند مكرر · مستند محذوف في الطابور.
 */
const party = "p1";
const other = "p2";
const at = "2026-12-20T10:00:00.000Z";

const invoice = { id: "inv-1", party_id: party, invoice_type: "credit_sale", total: 1000, paid_amount: 0, created_at: at } as unknown as Invoice;
const saleReturn = { id: "ret-1", party_id: party, invoice_type: "sale_return", total: 100, paid_amount: 0, created_at: at } as unknown as Invoice;

const allPayments = [
  { id: "pay-in-1", party_id: party, party_type: "customer", direction: "in", amount: 200, created_at: at },
  { id: "pay-out-1", party_id: party, party_type: "customer", direction: "out", amount: 55, created_at: at },
  { id: "pay-other", party_id: other, party_type: "customer", direction: "in", amount: 999, created_at: at },
  { id: "pay-dup", party_id: party, party_type: "customer", direction: "in", amount: 100, created_at: at },
] as unknown as Payment[];

const partyPayments = allPayments.filter((p) => (p as { party_id?: string }).party_id === party);
const invoices = [invoice, saleReturn];

describe("رصيد الطرف: سندات الطرف مقابل كل السندات", () => {
  it("نفس الرقم بالحرف", () => {
    const fromFull = mergeById(allPayments.filter((p) => (p as { party_id?: string }).party_id === party));
    const fromParty = mergeById(partyPayments);
    const a = invoiceBalance(invoice, 0, invoices, fromFull, "customer");
    const b = invoiceBalance(invoice, 0, invoices, fromParty, "customer");
    expect(b).toEqual(a);
  });

  it("سندات طرف تاني ما بتغيّرش الرقم", () => {
    const withOther = mergeById(partyPayments, allPayments);
    const withoutOther = mergeById(partyPayments);
    expect(invoiceBalance(invoice, 0, invoices, withOther, "customer")).toEqual(
      invoiceBalance(invoice, 0, invoices, withoutOther, "customer"),
    );
  });

  it("صف مكرر ما بيتحسبش مرتين", () => {
    const once = mergeById(partyPayments);
    const twice = mergeById(partyPayments, partyPayments);
    expect(twice).toHaveLength(once.length);
    expect(invoiceBalance(invoice, 0, invoices, twice, "customer")).toEqual(invoiceBalance(invoice, 0, invoices, once, "customer"));
  });
});
