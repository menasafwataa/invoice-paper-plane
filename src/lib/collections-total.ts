import { round2 } from "./format";

/**
 * The headline on the collections screen and the four tiles under it, from the same rows.
 *
 * The figure used to be dashed out whenever a server list had not answered, while the rows under it
 * were computed from the documents on the device - a total hidden behind a dash over a list of real
 * numbers. It is the sum of the rows on screen now, by construction, so the tiles always add up to
 * it and the rep can add the list up himself.
 */
export interface AgingRow {
  d0_30: number;
  d31_60: number;
  d61_90: number;
  over90: number;
  owed: number;
}

export const AGING_BUCKETS = ["d0_30", "d31_60", "d61_90", "over90"] as const;

/** One figure per age bucket: the sum of the rows shown, never a second query. */
export function bucketTotals(rows: AgingRow[]): Array<{ key: (typeof AGING_BUCKETS)[number]; value: number }> {
  return AGING_BUCKETS.map((key) => ({ key, value: round2(rows.reduce((sum, r) => sum + (Number(r[key]) || 0), 0)) }));
}

/** The headline: the same rows, added up. */
export function headlineTotal(rows: AgingRow[]): number {
  return round2(rows.reduce((sum, r) => sum + (Number(r.owed) || 0), 0));
}
