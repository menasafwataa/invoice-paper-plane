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
