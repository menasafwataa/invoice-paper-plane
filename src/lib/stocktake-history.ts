export interface StocktakeItem {
  id: string;
  name: string;
  /** الرقم اللي مينا كتبه — ده اللي بيترجّع. */
  qty: number;
  /** رقم النظام وقت الجرد، للعرض في الملخص. */
  systemQty: number;
}

export interface StocktakeRecord {
  id: string;
  at: number;
  items: StocktakeItem[];
}

export const STOCKTAKE_HISTORY_KEY = "stocktake-history-v1";
export const STOCKTAKE_HISTORY_MAX = 50;

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function pushStocktake(
  list: StocktakeRecord[],
  record: StocktakeRecord,
  max = STOCKTAKE_HISTORY_MAX,
): StocktakeRecord[] {
  const withoutSame = list.filter((r) => r.id !== record.id);
  const next = [...withoutSame, record].sort((a, b) => a.at - b.at);
  return next.length > max ? next.slice(next.length - max) : next;
}

export function readStocktakeHistory(): StocktakeRecord[] {
  try {
    const raw = store()?.getItem(STOCKTAKE_HISTORY_KEY);
    const parsed = raw ? (JSON.parse(raw) as StocktakeRecord[]) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((r) => r && typeof r.at === "number" && Array.isArray(r.items));
  } catch {
    return [];
  }
}

export function writeStocktakeHistory(list: StocktakeRecord[]): void {
  try {
    store()?.setItem(STOCKTAKE_HISTORY_KEY, JSON.stringify(list));
  } catch {
    return;
  }
}

export function recordStocktake(record: StocktakeRecord): void {
  if (!record.items.length) return;
  writeStocktakeHistory(pushStocktake(readStocktakeHistory(), record));
}

/** السطر اللي بيتكتب في سجل الجرد لكل صنف: «اسم · مطلوب ٠ · النظام ٥». */
export function traceLineOf(item: StocktakeItem): string {
  return `${item.name} · مطلوب ${item.qty} · النظام ${item.systemQty}`;
}

const LINE = /^(.*) · مطلوب (-?[\d.]+) · النظام (-?[\d.]+)$/;

/**
 * تعبئة أولى من سطور `st:write` اللي في السجل القديم: كل السطور اللي جوه نافذة ٥ دقايق بتتحسب
 * جردة واحدة. عشان أي جرد لسه في الـ٣٠٠ سطر يظهر في القايمة الجديدة من أول إصدار.
 */
export function seedFromTrace(rows: Array<{ at: number; step: string; text: string }>): StocktakeRecord[] {
  const writes = rows
    .filter((r) => r.step === "write")
    .map((r) => {
      const m = LINE.exec(r.text);
      if (!m) return null;
      return { at: r.at, item: { id: "", name: m[1]!, qty: Number(m[2]), systemQty: Number(m[3]) } };
    })
    .filter((r): r is { at: number; item: StocktakeItem } => !!r)
    .sort((a, b) => a.at - b.at);

  const groups: Array<{ at: number; items: StocktakeItem[] }> = [];
  for (const row of writes) {
    const last = groups[groups.length - 1];
    if (last && row.at - last.at <= 5 * 60 * 1000) last.items.push(row.item);
    else groups.push({ at: row.at, items: [row.item] });
  }
  return groups.map((g, i) => ({ id: `trace-${g.at}-${i}`, at: g.at, items: g.items }));
}

export interface RestoreRow {
  id: string;
  name: string;
  from: number;
  to: number;
}

/** اللي هيتغيّر فعلاً لو رجّعنا الجردة دي، على الأصناف اللي على الجهاز دلوقتي. */
export function restorePlan(
  record: StocktakeRecord,
  current: Array<{ id: string; name?: string | null; qty?: number | null }>,
): RestoreRow[] {
  const byId = new Map(current.map((p) => [p.id, p] as const));
  const byName = new Map(current.map((p) => [String(p.name ?? ""), p] as const));
  const out: RestoreRow[] = [];
  for (const item of record.items) {
    const product = (item.id ? byId.get(item.id) : undefined) ?? byName.get(item.name);
    if (!product) continue;
    const from = Number(product.qty) || 0;
    if (from === Number(item.qty)) continue;
    out.push({ id: product.id, name: String(product.name ?? item.name), from, to: Number(item.qty) });
  }
  return out;
}

export function restoreSummary(rows: RestoreRow[]): string {
  if (!rows.length) return "مفيش صنف رقمه هيتغيّر";
  const first = rows.slice(0, 3).map((r) => `${r.name}: ${r.from}→${r.to}`).join(" · ");
  return `${rows.length} صنف هيتغيّر — ${first}${rows.length > 3 ? " …" : ""}`;
}
