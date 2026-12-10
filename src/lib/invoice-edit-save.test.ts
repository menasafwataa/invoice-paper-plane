import { describe, expect, it } from "vitest";
import {
  balanceAfterEdit,
  balanceStaysPut,
  collectibleOnEdit,
  excessPaidOnEdit,
  formIsDirty,
  paidAfterTotalChange,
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
  it("keeps a نقدي invoice paid when it becomes آجل, the way the server does", () => {
    // The database keys the paid amount on the stored type (`v_old.invoice_type = 'cash_sale' →
    // paid = v_total`), so sending 0 only made the screen say «مدفوع 0» until the next refresh while
    // the server kept the invoice paid in full. The screen now sends what the server will keep.
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: { invoice_type: "cash_sale", paid_amount: 800 },
        paidNow: 800,
        kind: "credit",
        total: 800,
      }),
    ).toBe(800);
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

describe("paidAmountOnSave holds paid to the invoice total", () => {
  it("brings a paid amount down when an edit lowers the total under it", () => {
    // The edit that took 1,593 down to 1,413 left paid at 1,593, and the balance read the 180 as a
    // credit the customer never had.
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: { invoice_type: "credit_sale", paid_amount: 1593 },
        paidNow: 1413,
        kind: "credit",
        total: 1413,
      }),
    ).toBe(1413);
  });

  it("leaves the figure alone when the caller has no total (paper preview)", () => {
    expect(
      paidAmountOnSave({ isReturn: false, editing: { paid_amount: 1593 }, paidNow: 0 }),
    ).toBe(1593);
  });
});

describe("paidAfterTotalChange", () => {
  it("holds a figure that is now above the total", () => {
    expect(paidAfterTotalChange(1593, 1413)).toBe(1413);
    expect(paidAfterTotalChange(1590, 1587)).toBe(1587);
  });

  it("says nothing when the figure fits", () => {
    expect(paidAfterTotalChange(1413, 1413)).toBeNull();
    expect(paidAfterTotalChange(1000, 1413)).toBeNull();
    expect(paidAfterTotalChange(0, 0)).toBeNull();
  });

  it("does not act while the screen is still filling itself in", () => {
    // Items arrive after the first draw; a total of zero is not an invoice with nothing on it.
    expect(paidAfterTotalChange(1590, 0)).toBeNull();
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
  it("replaces the stored paid amount, held between nothing and the total", () => {
    expect(paidAmountOnSave({ isReturn: false, editing: credit, paidNow: 0, kind: "credit", total: 1110, editedPaid: 1010 })).toBe(1010);
    expect(paidAmountOnSave({ isReturn: false, editing: credit, paidNow: 0, kind: "credit", total: 1110, editedPaid: 5000 })).toBe(1110);
    expect(paidAmountOnSave({ isReturn: false, editing: credit, paidNow: 0, kind: "credit", total: 1110, editedPaid: -5 })).toBe(0);
  });
  it("leaves the stored figure alone when nothing was typed", () => {
    expect(paidAmountOnSave({ isReturn: false, editing: { ...credit, paid_amount: 300 }, paidNow: 0, kind: "credit", total: 1110, editedPaid: null })).toBe(300);
  });
});

describe("excessPaidOnEdit", () => {
  // The invoice keeps its own paid figure and the excess becomes a voucher on the party's account.
  it("takes the money over the invoice, to the piastre", () => {
    expect(excessPaidOnEdit({ isReturn: false, cashMode: false, typedPaid: 21000, total: 11821.5 })).toBe(9178.5);
  });

  it("takes nothing when he paid the invoice exactly", () => {
    expect(excessPaidOnEdit({ isReturn: false, cashMode: false, typedPaid: 11821.5, total: 11821.5 })).toBe(0);
  });

  it("takes nothing when he paid less than the invoice", () => {
    expect(excessPaidOnEdit({ isReturn: false, cashMode: false, typedPaid: 5000, total: 11821.5 })).toBe(0);
  });

  it("takes nothing on a نقدي invoice, where the paid field is not offered", () => {
    expect(excessPaidOnEdit({ isReturn: false, cashMode: true, typedPaid: 21000, total: 11821.5 })).toBe(0);
  });

  it("takes nothing on a return", () => {
    expect(excessPaidOnEdit({ isReturn: true, cashMode: false, typedPaid: 21000, total: 11821.5 })).toBe(0);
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
