export interface StocktakeItem {
  id: string;
  name: string;
  /** الرقم اللي مينا كتبه — ده اللي بيترجّع. */
  qty: number;
  /** رقم النظام وقت الجرد، للعرض في الملخص. */
  systemQty: number;
  /** الصنف اللي ما اتكتبش على قائمة الجهاز وقت الاعتماد — الجردة بتتسجل برضه. */
  failed?: boolean;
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

/**
 * **الجردات اللي في الطابور** (٢٧ ديسمبر ٢٠٢٦، مينا: «فين الجردات القديمه دي»): الجردة بتتسجّل في
 * السجل لحظة الاعتماد، بس لو الحفظ فشل (التخزين اتملأ) أو الاعتماد حصل قبل ما السجل يتكتب، العدّ
 * بيفضل موجود في الطابور لوحده — واللي بيدوّر على جردته مش بيلاقيها. الدالة دي بترجّع صفوف الجرد
 * (`stock_count`) كجردات للعرض، بنفس قاعدة التتبع: كل السطور اللي جوه ٥ دقايق = جردة واحدة.
 * **قراءة بس** — ما بتكتبش في السجل ولا في أي رقم.
 */
export function seedFromQueue(
  rows: Array<{ op?: string; createdAt?: number; args?: Record<string, unknown> }>,
  products: Array<{ id: string; name?: string | null }> = [],
): StocktakeRecord[] {
  const names = new Map(products.map((p) => [p.id, String(p.name ?? "")] as const));
  const counts = rows
    .filter((r) => r && r.op === "stock_count" && r.args && typeof r.args["id"] === "string")
    .map((r) => {
      const args = r.args as Record<string, unknown>;
      const id = String(args["id"]);
      return {
        at: Number(r.createdAt) || 0,
        item: { id, name: names.get(id) || id, qty: Number(args["qty"]) || 0, systemQty: Number(args["base"]) || 0 },
      };
    })
    .sort((a, b) => a.at - b.at);

  const groups: Array<{ at: number; items: StocktakeItem[] }> = [];
  for (const row of counts) {
    const last = groups[groups.length - 1];
    if (last && row.at - last.at <= 5 * 60 * 1000) last.items.push(row.item);
    else groups.push({ at: row.at, items: [row.item] });
  }
  return groups.map((g, i) => ({ id: `queue-${g.at}-${i}`, at: g.at, items: g.items }));
}

/**
 * **جردة واحدة = سطر واحد** (٢٤ ديسمبر ٢٠٢٦): السجل المرمّم من التتبع أو من الطابور بيدخل بمعرّف
 * مختلف عن الجردة المسجّلة. المطابقة بالمعرّف وبالوقت (أي سطرين فرقهم أقل من ٥ ثواني = نفس الجردة).
 */
export function missingStocktakes(list: StocktakeRecord[], extra: StocktakeRecord[]): StocktakeRecord[] {
  const known = new Set(list.map((r) => r.id));
  const times = list.map((r) => Number(r.at) || 0);
  return extra.filter(
    (r) => !known.has(r.id) && !times.some((t) => Math.abs(t - (Number(r.at) || 0)) < 5_000),
  );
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

/**
 * **زرار الاسترجاع ما يقولش رقم يخالف القايمة** (٣٠ ديسمبر ٢٠٢٦، مقيس على جردة ٣٠/١٢ ٠٨:٤٨):
 * القايمة كانت بتقول «١ صنف» (سطور الجردة) والزرار «رجّع الجرد ده (٠ صنف)» (اللي هيتغيّر فعلاً) —
 * رقمين لنفس الجردة على نفس الشاشة. الزرار بقى بيتكلم عن التغيير بس، ولما مفيش تغيير بيقولها
 * بالكلام بدل ما يحطّ صفر جنب واحد.
 */
export function restoreButtonText(plan: RestoreRow[], items: number): { kind: "nothing" | "restore"; n: number } {
  if (plan.length === 0) return { kind: "nothing", n: Math.max(0, Number(items) || 0) };
  return { kind: "restore", n: plan.length };
}

export function restoreSummary(rows: RestoreRow[]): string {
  if (!rows.length) return "مفيش صنف رقمه هيتغيّر";
  const first = rows.slice(0, 3).map((r) => `${r.name}: ${r.from}→${r.to}`).join(" · ");
  return `${rows.length} صنف هيتغيّر — ${first}${rows.length > 3 ? " …" : ""}`;
}

export interface MovementAfter {
  total: number;
  sales: number;
  purchases: number;
  returns: number;
  counts: number;
  /**
   * **تعديل كمية بإيد حد** (٣٠ ديسمبر ٢٠٢٦): كان بيتحسب في السلسلة وبيسيب أثر في الرصيد، بس
   * المعاينة كانت بتعدّ الفواتير والجرد بس — فحد يرجّع جردة قديمة والتعديل يتمسح في صمت من غير
   * ما السطر يقوله. التعديل مش فاتورة ومش جرد، فبقاله عدّاده.
   */
  manual: number;
  items: string[];
}

/**
 * **الحركات اللي حصلت بعد الجردة** (٢١ ديسمبر ٢٠٢٦، مينا): الاسترجاع بيكتب الكمية المطلقة، فلو
 * فيه بيع أو شراء أو مرتجع أو جرد تاني بعد الجردة دي، الكتابة هتمسح أثرهم. عشان كده المعاينة
 * لازم تقولهم قبل أي ضغطة، والاسترجاع ما يبقاش بضغطة واحدة لو فيه حركة.
 */
export function movementsAfter(
  record: StocktakeRecord,
  invoices: Array<{
    created_at?: string | null;
    invoice_type?: string | null;
    invoice_items?: Array<{ product_id?: string | null; product_name?: string | null }> | null;
  }>,
  writes: Array<{ op?: string; createdAt?: number; args?: unknown }> = [],
): MovementAfter {
  const ids = new Set(record.items.map((i) => i.id).filter(Boolean));
  const names = new Set(record.items.map((i) => i.name));
  const touched = (line: { product_id?: string | null; product_name?: string | null }) =>
    (line.product_id && ids.has(line.product_id)) || (line.product_name ? names.has(line.product_name) : false);

  const out: MovementAfter = { total: 0, sales: 0, purchases: 0, returns: 0, counts: 0, manual: 0, items: [] };
  const seen = new Set<string>();
  const note = (line: { product_id?: string | null; product_name?: string | null }) => {
    const key = String(line.product_id ?? line.product_name ?? "");
    if (key && !seen.has(key) && out.items.length < 10) {
      seen.add(key);
      out.items.push(String(line.product_name ?? key));
    }
  };

  for (const inv of invoices) {
    const at = inv.created_at ? Date.parse(inv.created_at) : NaN;
    if (!Number.isFinite(at) || at <= record.at) continue;
    const lines = (inv.invoice_items ?? []).filter(touched);
    if (!lines.length) continue;
    const type = String(inv.invoice_type ?? "");
    if (type === "cash_sale" || type === "credit_sale") out.sales += 1;
    else if (type === "purchase") out.purchases += 1;
    else if (type === "sale_return" || type === "purchase_return") out.returns += 1;
    else continue;
    out.total += 1;
    lines.forEach(note);
  }

  /**
   * **تعديل الكمية حركة برضه** (٣٠ ديسمبر ٢٠٢٦): الاسترجاع بيكتب كمية مطلقة، فأي «تعديل كمية» حصل
   * بعد الجردة بيتمسح — ولازم يتقال في المعاينة قبل الضغطة زي البيع والشراء.
   */
  for (const w of writes) {
    if (w.op !== "stock_movement") continue;
    const args = (w.args ?? {}) as { product_id?: string | null; kind?: string | null };
    if (String(args.kind ?? "") !== "manual") continue;
    if (!(Number(w.createdAt ?? 0) > record.at)) continue;
    if (args.product_id && ids.size && !ids.has(String(args.product_id))) continue;
    out.manual += 1;
    out.total += 1;
  }

  for (const w of writes) {
    if (w.op !== "stock_count") continue;
    const at = Number(w.createdAt ?? 0);
    if (!(at > record.at)) continue;
    const writeId = (w.args as { id?: string | null } | undefined)?.id;
    if (writeId && ids.size && !ids.has(writeId)) continue;
    out.counts += 1;
    out.total += 1;
  }
  return out;
}

export function movementsSentence(m: MovementAfter): string {
  if (m.total === 0) return "مفيش حركات مخزون على الأصناف دي بعد الجردة";
  const parts: string[] = [];
  if (m.sales) parts.push(`${m.sales} بيع`);
  if (m.purchases) parts.push(`${m.purchases} شراء`);
  if (m.returns) parts.push(`${m.returns} مرتجع`);
  if (m.counts) parts.push(`${m.counts} جرد`);
  if (m.manual) parts.push(`${m.manual} تعديل كمية`);
  return `${m.total} حركة مخزون بعد الجردة (${parts.join(" · ")}) — الاسترجاع هيمسح أثرها`;
}

/**
 * تسجيل الجردة بعد الاعتماد: **كل الأصناف اللي اتعدّت** بتتسجل، والفاشل بيتعلّم — عشان الجردة ما
 * تضيعش من السجل لما صنف واحد ما يتكتبش على قائمة الجهاز.
 */
export function recordCountedStocktake(
  items: Array<{ id: string; name: string; qty: number; systemQty: number }>,
  failedIds: Set<string> = new Set(),
  at = Date.now(),
): StocktakeRecord | null {
  if (!items.length) return null;
  const record: StocktakeRecord = {
    id: `c-${at}`,
    at,
    items: items.map((i) => ({ ...i, ...(failedIds.has(i.id) ? { failed: true } : {}) })),
  };
  recordStocktake(record);
  return record;
}
