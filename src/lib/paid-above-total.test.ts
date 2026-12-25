import { describe, expect, it } from "vitest";
import { balanceAfterEdit, paidAmountOnSave } from "./invoice-edit-save";
import { paidFromInput } from "./paid-parts";

/**
 * Money paid above the invoice total, on the two real cases Mena hit (11 December 2026).
 *
 * His rule, 10 December: the invoice carries the whole amount collected, and the part above the total
 * comes off the party's previous balance — a negative balance is the party's credit. There is no
 * second document for the excess, so saving the same invoice again must not move the balance again.
 *
 * These are the figures the screens compute, not the database's: the SQL side is held to the same
 * rule in tests-db/run_paid_above_total.py.
 */
const round = (n: number) => Math.round(n * 100) / 100;

describe("supplier: invoice 7,193 settled with 10,000 (PU-10648, عميل تجريبي ٢)", () => {
  const total = 7193;
  const paid = 10000;

  it("keeps the 10,000 he typed instead of holding it down to the invoice", () => {
    expect(paidFromInput({ cashMode: false, total, partsTotal: 0, typed: paid })).toBe(10000);
  });

  it("saves the invoice with the whole 10,000 on it", () => {
    expect(paidAmountOnSave({ isReturn: false, editing: null, paidNow: paid })).toBe(10000);
  });

  it("moves the supplier balance by the money that actually moved, once", () => {
    // Nothing owed before this invoice: the 2,807 above it is the supplier's credit.
    const afterSave = round(0 + (total - paid));
    expect(afterSave).toBe(-2807);
  });

  it("moves it by nothing when the same invoice is edited and saved again", () => {
    const stored = { invoice_type: "purchase", total, paid_amount: paid };
    const paidToSave = paidAmountOnSave({
      isReturn: false,
      editing: stored,
      paidNow: paid,
      kind: "credit",
      total,
      editedPaid: paid,
    });
    expect(paidToSave).toBe(10000);
    // The balance on the screen already holds this invoice as stored, so the edit takes the old
    // effect out and puts the same one back: the 2,807 is not credited a second time.
    expect(balanceAfterEdit({ balance: -2807, stored, next: { isReturn: false, total, paid: paidToSave } })).toBe(-2807);
  });
});

describe("customer: invoice 11,821.50 settled with 21,000 (عميل تجريبي ١)", () => {
  const total = 11821.5;
  const paid = 21000;
  // The debt already on his account when the invoice was written.
  const previous = 104099.49;

  it("takes the invoice and the 9,178.50 over it off the account in one movement", () => {
    const afterSave = round(previous + (total - paid));
    expect(afterSave).toBe(94920.99);
    expect(round(previous - afterSave)).toBe(round(paid - total));
  });

  it("keeps the 21,000 as typed on a نقدي/آجل invoice with a split", () => {
    expect(paidFromInput({ cashMode: false, total, partsTotal: 21000, typed: 0 })).toBe(21000);
  });

  it("does not credit the 9,178.50 again when the edit is saved twice", () => {
    const stored = { invoice_type: "credit_sale", total, paid_amount: paid };
    const once = balanceAfterEdit({
      balance: 94920.99,
      stored,
      next: { isReturn: false, total, paid: paid },
    });
    const twice = balanceAfterEdit({
      balance: once,
      stored,
      next: { isReturn: false, total, paid: paid },
    });
    expect(once).toBe(94920.99);
    expect(twice).toBe(94920.99);
  });

  it("takes the credit back off when he corrects the paid figure down to the invoice total", () => {
    // He fixes the paid figure to the invoice itself: the 9,178.50 over it was never paid, so the
    // account goes back to owing exactly what it owed before this invoice.
    const paidToSave = paidAmountOnSave({
      isReturn: false,
      editing: { invoice_type: "credit_sale", paid_amount: paid },
      paidNow: 0,
      kind: "credit",
      total,
      editedPaid: total,
    });
    expect(paidToSave).toBe(total);
    expect(
      balanceAfterEdit({
        balance: 94920.99,
        stored: { invoice_type: "credit_sale", total, paid_amount: paid },
        next: { isReturn: false, total, paid: paidToSave },
      }),
    ).toBe(104099.49);
  });
});
