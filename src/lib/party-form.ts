/**
 * Whether a party's folded details should be showing when the form opens.
 *
 * A new customer asks for the name alone. A customer who already has a phone number, a code, an
 * opening balance, a price list or a credit limit opens with those showing: nobody should save a
 * form while blind to a credit limit they set last month.
 */
export interface PartyFoldedFields {
  code?: string | null;
  phone?: string | null;
  address?: string | null;
  opening_balance?: number | string | null;
  credit_limit?: number | string | null;
  price_list_id?: string | null;
}

export function partyHasFoldedData(p: PartyFoldedFields): boolean {
  const num = (v: unknown) => Number(v ?? 0) || 0;
  return Boolean(
    (p.code ?? "").toString().trim() ||
      (p.phone ?? "").toString().trim() ||
      (p.address ?? "").toString().trim() ||
      num(p.opening_balance) !== 0 ||
      num(p.credit_limit) !== 0 ||
      (p.price_list_id ?? "").toString().trim(),
  );
}
