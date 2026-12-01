/** Paper size for printing and PDFs. Kept on the device (each phone may use a different printer). */
export type Paper = "a4" | "thermal80" | "thermal58";

const KEY = "print-paper";

export const PAPERS: Array<{ key: Paper; label: string; hint: string }> = [
  { key: "a4", label: "A4", hint: "طابعة مكتبية أو ملف PDF" },
  { key: "thermal80", label: "حراري 80 مم", hint: "طابعة إيصالات عريضة" },
  { key: "thermal58", label: "حراري 58 مم", hint: "طابعة إيصالات صغيرة (بلوتوث)" },
];

export function getPaper(): Paper {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "a4" || v === "thermal80" || v === "thermal58") return v;
  } catch {
    /* server render or private mode */
  }
  return "a4";
}

export function setPaper(p: Paper) {
  try {
    localStorage.setItem(KEY, p);
  } catch {
    /* private mode */
  }
}

/** CSS that fits the document to the chosen paper. */
export function paperCss(p: Paper): string {
  if (p === "a4") return "@page{margin:10mm} .doc{max-width:720px}";
  const mm = p === "thermal80" ? 80 : 58;
  const fs = p === "thermal80" ? 12 : 10;
  return (
    `@page{size:${mm}mm auto;margin:2mm} body{padding:0} .doc{max-width:${mm - 4}mm;font-size:${fs}px}` +
    ` table{font-size:${fs}px} th,td{padding:2px;border:0;border-bottom:1px dashed #999;color:#000;background:none}` +
    ` .head{padding-bottom:4px;margin-bottom:4px} .head h2{font-size:${fs + 4}px} .muted,.sum p{font-size:${fs}px}`
  );
}

/** Width in px of the PDF/image render for the chosen paper. */
export function paperWidthPx(p: Paper): number {
  return p === "a4" ? 720 : p === "thermal80" ? 300 : 220;
}
