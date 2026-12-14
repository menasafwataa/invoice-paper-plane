/**
 * The categories a shop actually uses, offered as a list instead of a blank box.
 *
 * The expense form asked the user to type the category from memory, with «عام، مواصلات، بضاعة...»
 * as a hint: a child cannot spell a category they have never typed, and the same expense ended up
 * under three spellings. The list is built from the expenses already on the phone, most used first,
 * with «عام» always there, and a way to add a new one.
 */
export const DEFAULT_EXPENSE_CATEGORY = "عام";

export function expenseCategories(rows: Array<{ category?: string | null }>): string[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const c = (r.category ?? "").trim();
    if (!c) continue;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const used = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ar"))
    .map(([c]) => c)
    .filter((c) => c !== DEFAULT_EXPENSE_CATEGORY);
  return [DEFAULT_EXPENSE_CATEGORY, ...used];
}
