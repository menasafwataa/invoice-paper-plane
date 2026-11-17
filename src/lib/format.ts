export function formatMoney(n: number | string | null | undefined): string {
  const num = Number(n) || 0;
  return num.toLocaleString("ar-EG", { maximumFractionDigits: 2 });
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ar-EG", { year: "numeric", month: "2-digit", day: "2-digit" });
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString("ar-EG", { year: "numeric", month: "2-digit", day: "2-digit" })} ${d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}`;
}

/** Accepts Arabic-Indic or Latin digits and returns a number (0 when empty/invalid). */
export function parseNumber(text: string): number {
  const latin = text
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[٫,]/g, ".")
    .replace(/[^\d.]/g, "");
  return Number(latin) || 0;
}
