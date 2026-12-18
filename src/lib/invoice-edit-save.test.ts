import { describe, expect, it } from "vitest";
import {
  balanceAfterEdit,
  balanceStaysPut,
  collectibleOnEdit,
  formIsDirty,
  kindSwitchBlocked,
  paidAmountOnSave,
  paidForKind,
  storedKindOf,
} from "./invoice-edit-save";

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

  it("counts the vouchers tied to the invoice before offering «دفع»", () => {
    // فاتورة ١٠٠٠ مدفوع منها ٠ وعليها سند مربوط ٤٠٠: لسه فيه ٦٠٠ → «دفع» بيظهر.
    const unpaid = { ...credit, paid_amount: 0 };
    expect(collectibleOnEdit(unpaid, 400)).toBe(true);
    // وسند ١٠٠٠ مربوط بيها خلّصها → مفيش «دفع» تاني.
    expect(collectibleOnEdit(unpaid, 1000)).toBe(false);
    expect(collectibleOnEdit(unpaid, 1000.004)).toBe(false);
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

describe("storedKindOf", () => {
  it("reads a sale from its own type", () => {
    expect(storedKindOf({ invoice_type: "cash_sale" })).toBe("cash");
    expect(storedKindOf({ invoice_type: "credit_sale", paid_amount: 900 })).toBe("credit");
  });

  it("reads a purchase from what was paid, because it has one type", () => {
    expect(storedKindOf({ invoice_type: "purchase", paid_amount: 500 }, 500)).toBe("cash");
    expect(storedKindOf({ invoice_type: "purchase", paid_amount: 200 }, 500)).toBe("credit");
    expect(storedKindOf({ invoice_type: "purchase", paid_amount: 0 }, 0)).toBe("credit");
  });

  it("has no kind for a return", () => {
    expect(storedKindOf({ invoice_type: "sale_return" })).toBeNull();
    expect(storedKindOf(null)).toBeNull();
  });
});

describe("paidForKind", () => {
  it("pays a نقدي invoice in full and an آجل one not at all", () => {
    expect(paidForKind("cash", 1250.5)).toBe(1250.5);
    expect(paidForKind("credit", 1250.5)).toBe(0);
  });

  it("never sends a negative amount", () => {
    expect(paidForKind("cash", -30)).toBe(0);
  });
});

describe("paidAmountOnSave when نقدي/آجل changed", () => {
  it("stops a نقدي invoice being paid when it becomes آجل", () => {
    // Mena's rule, 10 December 2026: آجل means the customer has not paid, and only what was actually
    // paid counts. The invoice owes its whole total again, on the device and on the server.
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: { invoice_type: "cash_sale", paid_amount: 800 },
        paidNow: 800,
        kind: "credit",
        total: 800,
      }),
    ).toBe(0);
  });

  it("pays a credit sale in full when it becomes نقدي", () => {
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: { invoice_type: "credit_sale", paid_amount: 300 },
        paidNow: 300,
        kind: "cash",
        total: 800,
      }),
    ).toBe(800);
  });

  it("does the same for a purchase, which carries the choice in what was paid", () => {
    const purchase = { invoice_type: "purchase", paid_amount: 0 };
    expect(
      paidAmountOnSave({ isReturn: false, editing: purchase, paidNow: 0, kind: "cash", total: 900 }),
    ).toBe(900);
    const paidPurchase = { invoice_type: "purchase", paid_amount: 900 };
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: paidPurchase,
        paidNow: 900,
        kind: "credit",
        total: 900,
      }),
    ).toBe(0);
  });

  it("keeps the stored amount when the choice did not change", () => {
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: { invoice_type: "credit_sale", paid_amount: 300 },
        paidNow: 999,
        kind: "credit",
        total: 800,
      }),
    ).toBe(300);
  });

  it("still sends zero for a return, whatever the choice", () => {
    expect(
      paidAmountOnSave({
        isReturn: true,
        editing: { invoice_type: "sale_return", paid_amount: 0 },
        paidNow: 0,
        kind: "cash",
        total: 800,
      }),
    ).toBe(0);
  });
});

describe("paidAmountOnSave keeps the money that actually moved", () => {
  it("keeps a paid amount above the invoice total on an edit", () => {
    // Mena, 10 December 2026: the invoice carries the full collected amount, and the part above the
    // total comes off the party's previous balance. Clamping it here erased the money from the record.
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: { invoice_type: "purchase", paid_amount: 11821.5 },
        paidNow: 21000,
        kind: "credit",
        total: 11821.5,
        editedPaid: 21000,
      }),
    ).toBe(21000);
  });

  it("keeps the stored figure above the total when the edit left the paid box alone", () => {
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: { invoice_type: "credit_sale", paid_amount: 1593 },
        paidNow: 0,
        kind: "credit",
        total: 1413,
      }),
    ).toBe(1593);
  });

  it("still holds a negative figure at zero", () => {
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: { invoice_type: "credit_sale", paid_amount: 100 },
        paidNow: 0,
        kind: "credit",
        total: 100,
        editedPaid: -40,
      }),
    ).toBe(0);
  });
});

describe("kindSwitchBlocked", () => {
  it("refuses the switch while the paid amount is above the total", () => {
    // Switching rewrites paid (zero for آجل, the whole total for نقدي), so a paid figure above the
    // total would vanish with it. He closes the paid amount first.
    expect(kindSwitchBlocked({ stored: "cash", kind: "credit", paid: 21000, total: 11821.5 })).toBe(true);
    expect(kindSwitchBlocked({ stored: "credit", kind: "cash", paid: 21000, total: 11821.5 })).toBe(true);
  });

  it("allows it once the paid amount fits, and when nothing is being switched", () => {
    expect(kindSwitchBlocked({ stored: "cash", kind: "credit", paid: 11821.5, total: 11821.5 })).toBe(false);
    expect(kindSwitchBlocked({ stored: "cash", kind: "cash", paid: 21000, total: 11821.5 })).toBe(false);
    expect(kindSwitchBlocked({ stored: null, kind: "credit", paid: 21000, total: 11821.5 })).toBe(false);
  });
});

describe("balanceAfterEdit", () => {
  const storedCash = { invoice_type: "cash_sale", total: 800, paid_amount: 800 };

  it("adds the whole invoice to the debt when a paid one becomes آجل", () => {
    expect(
      balanceAfterEdit({
        balance: 1200,
        stored: storedCash,
        next: { isReturn: false, total: 800, paid: 0 },
      }),
    ).toBe(2000);
  });

  it("takes the unpaid remainder off when an آجل invoice becomes نقدي", () => {
    expect(
      balanceAfterEdit({
        balance: 1700,
        stored: { invoice_type: "credit_sale", total: 800, paid_amount: 300 },
        next: { isReturn: false, total: 800, paid: 800 },
      }),
      // The 1700 already holds this invoice's 500 unpaid: paying it leaves 1200 owed.
    ).toBe(1200);
  });

  it("leaves the balance alone when nothing about the money changed", () => {
    expect(
      balanceAfterEdit({
        balance: 1700,
        stored: { invoice_type: "credit_sale", total: 800, paid_amount: 300 },
        next: { isReturn: false, total: 800, paid: 300 },
      }),
    ).toBe(1700);
  });

  it("counts a corrected total once, not twice", () => {
    expect(
      balanceAfterEdit({
        balance: 1700,
        stored: { invoice_type: "credit_sale", total: 800, paid_amount: 0 },
        next: { isReturn: false, total: 500, paid: 0 },
      }),
    ).toBe(1400);
  });

  it("lowers the balance when the invoice is paid above its total", () => {
    expect(
      // The balance already holds the invoice as stored (104,099.49 of previous debt + 11,821.5 on
      // this invoice); paying 21,000 leaves the 9,178.5 difference off the party's balance.
      balanceAfterEdit({
        balance: 115920.99,
        stored: { invoice_type: "purchase", total: 11821.5, paid_amount: 0 },
        next: { isReturn: false, total: 11821.5, paid: 21000 },
      }),
    ).toBe(94920.99);
  });

  it("handles a return on either side", () => {
    expect(
      balanceAfterEdit({
        balance: 1000,
        stored: { invoice_type: "sale_return", total: 200, paid_amount: 0 },
        next: { isReturn: true, total: 300, paid: 0 },
      }),
    ).toBe(900);
  });
});

describe("a paid figure typed on an edit", () => {
  const credit = { invoice_type: "credit_sale", paid_amount: 0 };
  it("replaces the stored paid amount, held at nothing from below only", () => {
    expect(paidAmountOnSave({ isReturn: false, editing: credit, paidNow: 0, kind: "credit", total: 1110, editedPaid: 1010 })).toBe(1010);
    // Above the total is kept: it is money that moved, and the difference comes off the old balance.
    expect(paidAmountOnSave({ isReturn: false, editing: credit, paidNow: 0, kind: "credit", total: 1110, editedPaid: 5000 })).toBe(5000);
    expect(paidAmountOnSave({ isReturn: false, editing: credit, paidNow: 0, kind: "credit", total: 1110, editedPaid: -5 })).toBe(0);
  });
  it("leaves the stored figure alone when nothing was typed", () => {
    expect(paidAmountOnSave({ isReturn: false, editing: { ...credit, paid_amount: 300 }, paidNow: 0, kind: "credit", total: 1110, editedPaid: null })).toBe(300);
  });
});

describe("فاتورة جديدة: نفس دالة الرصيد اللي في التعديل", () => {
  // الشاشة كانت بتكتب المعادلة تاني بنفسها للفاتورة الجديدة. أي فرق بين النسختين = «الرصيد بعد
  // الفاتورة» اللي بيقراه قبل الحفظ يخالف الأثر اللي الحفظ بيسيبه (مراجعة ١٨ ديسمبر ٢٠٢٦).
  const ZERO = { invoice_type: null, total: 0, paid_amount: 0 };
  const oldNewInvoiceFormula = (balance: number, kind: string, total: number, paid: number) =>
    Math.round(
      (balance + (kind === "sale_return" || kind === "purchase_return" ? -total : total - paid)) * 100,
    ) / 100;

  it.each([
    ["cash_sale", 1000, 300, 300],
    ["cash_sale", 1000, 300, 0],
    ["credit_sale", 250.5, 400, 100],
    ["purchase", -80, 900, 900],
    ["sale_return", 600, 150, 0],
    ["purchase_return", -40, 250, 0],
    ["cash_sale", 0, 0, 0],
  ] as const)("%s: رصيد %d وفاتورة %d مدفوع %d", (kind, balance, total, paid) => {
    const isReturn = kind === "sale_return" || kind === "purchase_return";
    expect(
      balanceAfterEdit({ balance, stored: ZERO, next: { isReturn, total, paid } }),
    ).toBe(oldNewInvoiceFormula(balance, kind, total, paid));
  });

  it("الكسور العشرية ما تعملش فرق بين النسختين", () => {
    const isReturn = false;
    expect(
      balanceAfterEdit({ balance: 0.1, stored: ZERO, next: { isReturn, total: 0.2, paid: 0 } }),
    ).toBe(oldNewInvoiceFormula(0.1, "cash_sale", 0.2, 0));
  });
});

describe("balanceStaysPut", () => {
  // The row says «الرصيد زي ما هو» only when that is true of this save.
  it("holds on a نقدي invoice that was already نقدي", () => {
    expect(balanceStaysPut({ cashMode: true, extraPaid: 0, stored: { invoice_type: "cash_sale", total: 500, paid_amount: 500 } })).toBe(true);
  });

  it("is dropped when a credit invoice is switched to نقدي", () => {
    expect(balanceStaysPut({ cashMode: true, extraPaid: 0, stored: { invoice_type: "credit_sale", total: 500, paid_amount: 0 } })).toBe(false);
  });

  it("is dropped when an excess is being recorded", () => {
    expect(balanceStaysPut({ cashMode: true, extraPaid: 9178.5, stored: { invoice_type: "cash_sale", total: 500, paid_amount: 500 } })).toBe(false);
  });

  it("holds on a new نقدي invoice, which changes nothing either", () => {
    expect(balanceStaysPut({ cashMode: true, extraPaid: 0, stored: null })).toBe(true);
  });

  it("is never said on آجل", () => {
    expect(balanceStaysPut({ cashMode: false, extraPaid: 0, stored: null })).toBe(false);
  });
});
