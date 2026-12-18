/**
 * A key for comparing Arabic names the way a person reads them: ة and ه, ي and ى, the hamza
 * forms of alef, diacritics, tatweel, case and extra spaces do not make two names different.
 * «بامية بسمة» and «باميه بسمه» have the same key.
 */
export function nameKey(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** The one item whose name matches, or undefined when none or more than one does. */
export function uniqueByName<T extends { name: string }>(items: T[], typed: string): T | undefined {
  const key = nameKey(typed);
  if (!key) return undefined;
  const hits = items.filter((p) => nameKey(p.name) === key);
  return hits.length === 1 ? hits[0] : undefined;
}

/**
 * Names that belong to more than one item. Two rows that read the same to a person - spacing, hamza
 * forms, ة/ه, ى/ي - are one item to him, and a picker that shows both without a word looks broken.
 * The picker keeps both (each row has its own stock and cost) but marks them, so a real duplicate is
 * seen and merged instead of being hidden.
 */
export function duplicateNameKeys<T extends { name: string }>(items: T[]): Set<string> {
  const counts = new Map<string, number>();
  for (const it of items) {
    const key = nameKey(it.name);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, n]) => n > 1).map(([k]) => k));
}
