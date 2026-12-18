/**
 * Paper for printing and PDFs. Kept on the device, because the paper belongs to the printer that is
 * paired with that phone, not to the invoice.
 *
 * Thermal rolls are narrower than the paper: an 80mm roll has a 72mm print head, a 58mm roll has
 * 48mm. The page is set to the printable width, so nothing is cut off on the right.
 *
 * A receipt is also as tall as its content, and CSS has no way to say "page as tall as the receipt":
 * `@page { size: 72mm auto }` is not valid and browsers drop it, which is why a receipt printed on
 * A4 used to come out tiny at the top of the sheet. The height is measured from the rendered receipt
 * and written into the page rule, so one page is one receipt.
 */
export type Paper = "a4" | "thermal80" | "thermal58";

const KEY = "print-paper";

export const PAPERS: Array<{ key: Paper; label: string; hint: string }> = [
  { key: "a4", label: "A4", hint: "طابعة مكتبية أو ملف PDF" },
  { key: "thermal80", label: "حراري 80 مم", hint: "طابعة إيصالات عريضة (72 مم طباعة)" },
  { key: "thermal58", label: "حراري 58 مم", hint: "طابعة إيصالات صغيرة (48 مم طباعة)" },
];

/** How wide the ink actually reaches, in mm, for each paper. */
export const PRINTABLE_MM: Record<Paper, number> = { a4: 190, thermal80: 72, thermal58: 48 };

export function printableWidthMm(paper: Paper): number {
  return PRINTABLE_MM[paper];
}

export function mmToPx(mm: number): number {
  return Math.round((mm * 96) / 25.4);
}

export function pxToMm(px: number): number {
  return (px * 25.4) / 96;
}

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

/**
 * The page rule for a document. For a receipt, `receiptHeightMm` is the measured height of the
 * content; without it the page falls back to a tall roll so nothing is cut off.
 */
export function pageCss(paper: Paper, receiptHeightMm?: number): string {
  if (paper === "a4") return "@page{size:A4;margin:10mm} .doc{max-width:190mm}";
  const width = PRINTABLE_MM[paper];
  const fontPx = paper === "thermal80" ? 12 : 10;
  const height = Math.max(20, Math.ceil(receiptHeightMm ?? 297));
  return (
    `@page{size:${width}mm ${height}mm;margin:0} body{margin:0;padding:0}` +
    ` .doc{width:${width}mm;max-width:${width}mm;font-size:${fontPx}px}` +
    ` table{font-size:${fontPx}px} th,td{padding:2px;border:0;border-bottom:1px dashed #999;color:#000;background:none}` +
    ` .head{padding-bottom:4px;margin-bottom:4px} .head h2{font-size:${fontPx + 4}px} .muted,.sum p{font-size:${fontPx}px}`
  );
}

/** Width in px of the PDF/image render for the chosen paper: the printable width, not the roll. */
export function paperWidthPx(paper: Paper): number {
  return paper === "a4" ? 720 : mmToPx(PRINTABLE_MM[paper]);
}

/**
 * How the receipt reaches the printer: straight from the browser over Bluetooth, or handed to RawBT
 * for a printer the browser cannot reach. Kept on the device, like the paper.
 */
export type PrintRoute = "ble" | "rawbt";

const ROUTE_KEY = "print-route";

export function getPrintRoute(): PrintRoute {
  try {
    return localStorage.getItem(ROUTE_KEY) === "rawbt" ? "rawbt" : "ble";
  } catch {
    return "ble";
  }
}

export function setPrintRoute(route: PrintRoute) {
  try {
    localStorage.setItem(ROUTE_KEY, route);
  } catch {
    /* private mode */
  }
}

/** How big the invoice's own text and logo print. Kept on the device, like the paper. */
export type SizeStep = "normal" | "large" | "larger";

const TEXT_KEY = "invoice-text-size";
const LOGO_KEY = "invoice-logo-size";

export const SIZES: Array<{ key: SizeStep; label: string }> = [
  { key: "normal", label: "عادي" },
  { key: "large", label: "كبير" },
  { key: "larger", label: "أكبر" },
];

const SCALE: Record<SizeStep, number> = { normal: 1, large: 1.18, larger: 1.35 };
const LOGO_SCALE: Record<SizeStep, number> = { normal: 1, large: 1.5, larger: 2 };

function readStep(key: string, fallback: SizeStep): SizeStep {
  try {
    const v = localStorage.getItem(key);
    if (v === "normal" || v === "large" || v === "larger") return v;
  } catch {
    /* server render or private mode */
  }
  return fallback;
}

/** Big by default: the sheet is read at arm's length in a shop, not on a desk. */
export function getTextSize(): SizeStep {
  return readStep(TEXT_KEY, "large");
}

export function setTextSize(v: SizeStep) {
  try {
    localStorage.setItem(TEXT_KEY, v);
  } catch {
    /* private mode */
  }
}

export function getLogoSize(): SizeStep {
  return readStep(LOGO_KEY, "large");
}

export function setLogoSize(v: SizeStep) {
  try {
    localStorage.setItem(LOGO_KEY, v);
  } catch {
    /* private mode */
  }
}

export function textScale(): number {
  return SCALE[getTextSize()];
}

export function logoScale(): number {
  return LOGO_SCALE[getLogoSize()];
}
