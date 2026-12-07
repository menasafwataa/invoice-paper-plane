/**
 * What an edit is allowed to change, and what it must leave alone.
 *
 * Correcting an invoice rewrites its lines and its totals. The money already recorded — how much
 * was paid and by which methods — belongs to the receipts, not to the correction. The screen used
 * to send whatever the payment dialog held, so saving a fixed line could quietly restate what the
 * customer had paid. Money moves only through «دفع», which writes a real receipt on the party's
 * statement; saving an edit sends the invoice's own figures back unchanged.
 */

/** The paid amount an edit sends: the invoice's own figure, never the form's. */
export function paidAmountOnSave(input: {
  isReturn: boolean;
  editing: { paid_amount?: number | string | null } | null;
  paidNow: number;
}): number {
  if (input.isReturn) return 0;
  if (input.editing) return Math.max(Number(input.editing.paid_amount) || 0, 0);
  return Math.max(Number(input.paidNow) || 0, 0);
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

/** A form is dirty only against a known clean copy; before that it is still settling. */
export function formIsDirty(clean: string | null, current: string): boolean {
  return clean !== null && current !== clean;
}
