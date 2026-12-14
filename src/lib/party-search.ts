import type { Party } from "@/lib/types";

/**
 * A customer or supplier list, prepared once so searching it does not rebuild it on every keystroke.
 *
 * The name box used to lowercase every name and filter the whole list on every render — twice, for
 * the matches and for the exact match — while the list was also being fetched. With thousands of
 * customers on the phone that is the pause Mena felt when he opened an invoice and started typing.
 */
export interface PartyIndex {
  rows: Party[];
  /** الاسم بحروف صغيرة، محسوب مرة واحدة لكل قايمة. */
  keys: string[];
}

export function partyIndex(parties: Party[]): PartyIndex {
  return { rows: parties, keys: parties.map((p) => p.name.toLowerCase()) };
}

export interface PartyMatches {
  /** أول `limit` صف بيحتوي على اللي اتكتب. */
  rows: Party[];
  /** الصف اللي اسمه بالظبط هو اللي اتكتب — حتى لو كان بعد أول `limit`. */
  exact: Party | null;
  /** عدد المطابقات كلها، مش أول `limit` بس: السطر تحت الخانة بيعدّها. */
  count: number;
}

export function matchParties(index: PartyIndex, query: string, limit = 8): PartyMatches {
  const q = query.trim().toLowerCase();
  if (!q) return { rows: index.rows.slice(0, limit), exact: null, count: index.rows.length };
  const rows: Party[] = [];
  let count = 0;
  let exact: Party | null = null;
  for (let i = 0; i < index.rows.length; i++) {
    const key = index.keys[i] ?? "";
    if (!key.includes(q)) continue;
    count += 1;
    if (!exact && key === q) exact = index.rows[i] ?? null;
    if (rows.length < limit) rows.push(index.rows[i]!);
  }
  return { rows, exact, count };
}
