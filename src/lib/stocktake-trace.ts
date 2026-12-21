export interface StocktakeTraceRow {
  at: number;
  step: "input" | "counts" | "approve" | "write" | "after";
  text: string;
}

export const STOCKTAKE_TRACE_KEY = "stocktake-trace-v1";
export const STOCKTAKE_TRACE_MAX = 300;

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readStocktakeTrace(): StocktakeTraceRow[] {
  try {
    const raw = store()?.getItem(STOCKTAKE_TRACE_KEY);
    const rows = raw ? (JSON.parse(raw) as StocktakeTraceRow[]) : [];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export function traceStocktake(step: StocktakeTraceRow["step"], text: string): void {
  const ls = store();
  if (!ls) return;
  try {
    const rows = [...readStocktakeTrace(), { at: Date.now(), step, text: text.slice(0, 400) }].slice(-STOCKTAKE_TRACE_MAX);
    ls.setItem(STOCKTAKE_TRACE_KEY, JSON.stringify(rows));
  } catch {
    /* التتبع مساعد، مش شرط للجرد */
  }
}


/**
 * **كتابة مؤجّلة** (٢١ ديسمبر ٢٠٢٦): الكتابة في التخزين مع كل سطر كانت بتتنادى مع كل خانة جرد،
 * وقراءة ٣٠٠ سطر + `JSON.stringify` + كتابة متزامنة على تليفون بطيء = تجميد الشاشة. السطور بتتجمع
 * في الرام وبتتكتب مرة واحدة بعد هدوء قصير (أو فورًا لما الجرد يتعتمد).
 */
let pendingRows: StocktakeTraceRow[] | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export function flushStocktakeTrace(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const rows = pendingRows;
  pendingRows = null;
  if (!rows) return;
  try {
    store()?.setItem(STOCKTAKE_TRACE_KEY, JSON.stringify(rows.slice(-STOCKTAKE_TRACE_MAX)));
  } catch {
    return;
  }
}

export function traceStocktakeSoon(step: StocktakeTraceRow["step"], text: string, quietMs = 700): void {
  const ls = store();
  if (!ls) return;
  const base = pendingRows ?? readStocktakeTrace();
  pendingRows = [...base, { at: Date.now(), step, text: text.slice(0, 400) }].slice(-STOCKTAKE_TRACE_MAX);
  if (flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushStocktakeTrace();
  }, quietMs);
}

export function clearStocktakeTrace(): void {
  try {
    store()?.removeItem(STOCKTAKE_TRACE_KEY);
  } catch {
    /* noop */
  }
}

export function stocktakeTraceText(): string {
  return readStocktakeTrace()
    .map((r) => `${new Date(r.at).toLocaleTimeString("en-GB")} · st:${r.step} · ${r.text}`)
    .join("\n");
}
