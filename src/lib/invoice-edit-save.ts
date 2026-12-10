/**
 * What an edit is allowed to change, and what it must leave alone.
 *
 * Correcting an invoice rewrites its lines and its totals. The money already recorded — how much
 * was paid and by which methods — belongs to the receipts, not to the correction. The screen used
 * to send whatever the payment dialog held, so saving a fixed line could quietly restate what the
 * customer had paid. Money moves only through «دفع», which writes a real receipt on the party's
 * statement; saving an edit sends the invoice's own figures back unchanged.
 */

/** نقدي or آجل, the way the screen offers it. */
export type PayKind = "cash" | "credit";

/** What a نقدي invoice is paid: all of it. آجل owes the whole total, so nothing is paid. */
export function paidForKind(kind: PayKind, total: number): number {
  return kind === "cash" ? Math.max(Number(total) || 0, 0) : 0;
}

/**
 * The نقدي/آجل an invoice is stored as. A sale says it with its own type; a purchase has one type in
 * the database, so it is read from what was paid (paid in full is نقدي, anything less is آجل).
 */
export function storedKindOf(
  inv: { invoice_type?: string | null; paid_amount?: number | string | null } | null,
  total = 0,
): PayKind | null {
  if (!inv) return null;
  if (inv.invoice_type === "cash_sale") return "cash";
  if (inv.invoice_type === "credit_sale") return "credit";
  if (inv.invoice_type === "purchase") {
    const all = Number(total) || 0;
    return all > 0 && (Number(inv.paid_amount) || 0) >= all - 0.004 ? "cash" : "credit";
  }
  return null;
}

/**
 * The paid figure once the invoice total has moved under it. Null means there is nothing to change.
 *
 * A figure typed for a bigger invoice used to stay in the box after a line was removed or a discount
 * was entered, and the difference was saved as a payment on the party's account: a receipt for money
 * no one handed over. The box is held to the total whenever the total itself changes. A total of zero
 * is the screen still filling itself in, not a real invoice, and nothing is held there.
 */
export function paidAfterTotalChange(paid: number, total: number): number | null {
  const typed = Math.max(Number(paid) || 0, 0);
  const all = Math.max(Number(total) || 0, 0);
  if (!(all > 0)) return null;
  if (typed <= all + 0.004) return null;
  return Math.round(all * 100) / 100;
}

/**
 * What he paid over the invoice itself. A figure above the total is not a bigger invoice: the
 * invoice stays paid up to its total, and the rest is a payment on the party's account with its own
 * voucher. Before this the excess was quietly dropped and the money left his books.
 */
export function excessPaidOnEdit(input: {
  isReturn: boolean;
  cashMode: boolean;
  typedPaid: number;
  total: number;
}): number {
  if (input.isReturn || input.cashMode) return 0;
  return (
    Math.round(Math.max((Number(input.typedPaid) || 0) - (Number(input.total) || 0), 0) * 100) / 100
  );
}

/**
 * The paid amount an edit sends: the invoice's own figure, never the form's — unless the screen
 * changed نقدي/آجل, and then the money follows the choice, in full, both ways.
 */
export function paidAmountOnSave(input: {
  isReturn: boolean;
  editing: { paid_amount?: number | string | null; invoice_type?: string | null } | null;
  paidNow: number;
  /** The choice on the screen now, when the screen offers one. */
  kind?: PayKind;
  total?: number;
  /**
   * What he typed in the «المدفوع» box of the edit, or null when he left it alone. This is the
   * invoice's own paid figure, the one the balance and the paper both read, so a figure typed here
   * replaces it; it never adds to it, and it is held between nothing and the total.
   */
  editedPaid?: number | null;
}): number {
  if (input.isReturn) return 0;
  if (input.editing && input.editedPaid != null && Number.isFinite(input.editedPaid)) {
    const all = Math.max(Number(input.total) || 0, 0);
    return Math.round(Math.min(Math.max(input.editedPaid, 0), all) * 100) / 100;
  }
  if (input.editing) {
    const stored = storedKindOf(input.editing, input.total);
    const all = Math.max(Number(input.total) || 0, 0);
    if (input.kind && stored && input.kind !== stored) {
      // A نقدي sale switched to آجل keeps what was received. The database keys the paid amount on
      // the type the invoice already had (`v_old.invoice_type = 'cash_sale' → paid = v_total`), so
      // sending 0 here only made the screen disagree with the server by the whole invoice until the
      // next refresh. A purchase has one stored type and reads its kind from what was paid, so there
      // the switch still follows the choice.
      if (input.kind === "credit" && input.editing.invoice_type === "cash_sale") {
        return Math.round(all * 100) / 100;
      }
      return paidForKind(input.kind, all);
    }
    const paid = Math.max(Number(input.editing.paid_amount) || 0, 0);
    // The invoice's own paid figure is never above its own total. An edit that lowered the total
    // under it used to leave paid > total, and the balance reads that as money the party is owed —
    // a credit nobody gave. The excess is a voucher on the account, never a bigger paid amount.
    // A caller with no total in hand (the paper preview) keeps the figure it was given.
    if (!Number.isFinite(Number(input.total))) return paid;
    return Math.round(Math.min(paid, all) * 100) / 100;
  }
  return Math.max(Number(input.paidNow) || 0, 0);
}

/**
 * The party's balance after an edit. The balance on the screen already holds the invoice as it is
 * stored, so the edit takes its old effect out and puts the new one in: a نقدي invoice adds nothing,
 * an آجل one adds what is still owed. Without this the line kept showing the invoice twice.
 */
export function balanceAfterEdit(input: {
  balance: number;
  stored: {
    invoice_type?: string | null;
    total?: number | string | null;
    paid_amount?: number | string | null;
  };
  next: { isReturn: boolean; total: number; paid: number };
}): number {
  const storedTotal = Number(input.stored.total) || 0;
  const storedPaid = Number(input.stored.paid_amount) || 0;
  const storedReturn =
    input.stored.invoice_type === "sale_return" || input.stored.invoice_type === "purchase_return";
  const before = storedReturn ? -storedTotal : Math.max(storedTotal - storedPaid, 0);
  const after = input.next.isReturn ? -input.next.total : Math.max(input.next.total - input.next.paid, 0);
  return Math.round((input.balance - before + after) * 100) / 100;
}

/**
 * Whether «دفع» is offered on an edited invoice: a named party, and money still owed on it.
 * A cash sale is paid in full by definition, and a return owes nothing in this direction.
 */
export function collectibleOnEdit(
  inv: {
    invoice_type?: string | null;
    party_id?: string | null;
    total?: number | string | null;
    paid_amount?: number | string | null;
  } | null,
): boolean {
  if (!inv || !inv.party_id) return false;
  const type = inv.invoice_type ?? "";
  if (type !== "credit_sale" && type !== "purchase") return false;
  const remaining = (Number(inv.total) || 0) - (Number(inv.paid_amount) || 0);
  return remaining > 0.005;
}

/**
 * Whether the balance row may still say «الرصيد زي ما هو». Only when this save cannot move the
 * balance: a نقدي invoice that was already نقدي, with no excess going onto the account. A credit
 * invoice switched to نقدي pays the balance down, and an excess lowers it further — both make the
 * claim false, and a row that contradicts itself is how he learns not to trust the other numbers.
 */
export function balanceStaysPut(input: {
  cashMode: boolean;
  extraPaid: number;
  stored: {
    invoice_type?: string | null;
    paid_amount?: number | string | null;
    total?: number | string | null;
  } | null;
}): boolean {
  if (!input.cashMode) return false;
  if ((Number(input.extraPaid) || 0) !== 0) return false;
  if (!input.stored) return true;
  return storedKindOf(input.stored, Number(input.stored.total) || 0) === "cash";
}

/** A form is dirty only against a known clean copy; before that it is still settling. */
export function formIsDirty(clean: string | null, current: string): boolean {
  return clean !== null && current !== clean;
}
