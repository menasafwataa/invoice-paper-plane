import { describe, expect, it } from "vitest";
import { collectibleOnEdit, formIsDirty, paidAmountOnSave } from "./invoice-edit-save";

describe("paidAmountOnSave", () => {
  it("keeps the invoice's own paid amount when editing", () => {
    expect(paidAmountOnSave({ isReturn: false, editing: { paid_amount: 250 }, paidNow: 999 })).toBe(
      250,
    );
  });

  it("keeps a zero paid amount on an edit rather than taking the form's figure", () => {
    expect(paidAmountOnSave({ isReturn: false, editing: { paid_amount: 0 }, paidNow: 400 })).toBe(0);
  });

  it("reads a stored paid amount that arrived as a string", () => {
    expect(
      paidAmountOnSave({ isReturn: false, editing: { paid_amount: "120.5" }, paidNow: 0 }),
    ).toBe(120.5);
  });

  it("uses what the form collected on a new invoice", () => {
    expect(paidAmountOnSave({ isReturn: false, editing: null, paidNow: 300 })).toBe(300);
  });

  it("sends zero for a return, whichever way it was reached", () => {
    expect(paidAmountOnSave({ isReturn: true, editing: { paid_amount: 90 }, paidNow: 90 })).toBe(0);
    expect(paidAmountOnSave({ isReturn: true, editing: null, paidNow: 90 })).toBe(0);
  });

  it("never sends a negative paid amount", () => {
    expect(paidAmountOnSave({ isReturn: false, editing: null, paidNow: -50 })).toBe(0);
    expect(paidAmountOnSave({ isReturn: false, editing: { paid_amount: -5 }, paidNow: 0 })).toBe(0);
  });
});

describe("collectibleOnEdit", () => {
  const credit = {
    invoice_type: "credit_sale",
    party_id: "p1",
    total: 1000,
    paid_amount: 400,
  };

  it("offers «دفع» on a credit sale that still owes money", () => {
    expect(collectibleOnEdit(credit)).toBe(true);
  });

  it("offers it on a credit purchase too", () => {
    expect(collectibleOnEdit({ ...credit, invoice_type: "purchase" })).toBe(true);
  });

  it("offers nothing when the invoice is fully paid", () => {
    expect(collectibleOnEdit({ ...credit, paid_amount: 1000 })).toBe(false);
    expect(collectibleOnEdit({ ...credit, paid_amount: 1000.004 })).toBe(false);
  });

  it("offers nothing on a cash sale, which is paid in full by definition", () => {
    expect(collectibleOnEdit({ ...credit, invoice_type: "cash_sale" })).toBe(false);
  });

  it("offers nothing on returns", () => {
    expect(collectibleOnEdit({ ...credit, invoice_type: "sale_return" })).toBe(false);
    expect(collectibleOnEdit({ ...credit, invoice_type: "purchase_return" })).toBe(false);
  });

  it("offers nothing without a named party", () => {
    expect(collectibleOnEdit({ ...credit, party_id: null })).toBe(false);
    expect(collectibleOnEdit(null)).toBe(false);
  });

  it("reads totals that arrived as strings", () => {
    expect(collectibleOnEdit({ ...credit, total: "800", paid_amount: "300" })).toBe(true);
    expect(collectibleOnEdit({ ...credit, total: "800", paid_amount: "800" })).toBe(false);
  });
});

describe("formIsDirty", () => {
  it("says nothing is dirty before a clean copy exists", () => {
    expect(formIsDirty(null, "anything")).toBe(false);
  });

  it("is quiet when the form still matches the saved invoice", () => {
    expect(formIsDirty("a", "a")).toBe(false);
  });

  it("notices a changed form", () => {
    expect(formIsDirty("a", "b")).toBe(true);
  });
});
