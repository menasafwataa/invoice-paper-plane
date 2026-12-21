import { readSavedList, writeOfflineEntryOnly } from "./offline-cache";

/**
 * **سجل حركات المخزون على الجهاز** (٢١ ديسمبر ٢٠٢٦، قرار مينا: «الرصيد = مجموع الحركات المسجلة»).
 *
 * المشكلة اللي الدالة دي بتحلها: اعتماد الجرد كان بيكتب **رقم** في قايمة الأصناف ويسيب **حركته في
 * الطابور**. أول ما الـwrite يتشال من الطابور، الحركة تختفي والرقم يفضل — فشاشة تقول ٠ وشاشة تقول
 * −١٢ لنفس الصنف. السجل ده بيخلي حركة الجرد **دايمة على الجهاز** زي أي حركة تانية.
 *
 * المفتاح اللي بيتخزن بيه هو نفسه اللي «فحص الأرصدة» بيقرا منه (`stock_movements`)، فالفحص والحركة
 * ما يقدروش يختلفوا.
 */
export const STOCK_LOG_KEY = "stock_movements";
/** سقف السجل: الحركات القديمة بتتطوى، وأقدم حركة بتتحوّل لسطر افتتاحي بدل ما تختفي. */
export const STOCK_LOG_MAX = 5000;

export interface StockLogRow {
  /** معرّف السطر — ثابت عشان نفس الحركة ما تتسجلش مرتين. */
  id: string;
  product_id: string;
  qty_before: number;
  qty_after: number;
  /** `count` جرد · `manual` تعديل يدوي · `opening` رصيد افتتاحي. */
  kind: "count" | "manual" | "opening" | string;
  at: string;
  /** معرّف الكتابة في الطابور لو الحركة جاية منها — بيمنع العدّ مرتين. */
  client_id?: string | null;
  warehouse_id?: string | null;
}

const r3 = (n: number) => Math.round((Number(n) || 0) * 1000) / 1000;

/** سطور السجل من الجهاز، أو `undefined` لو السجل مش موجود خالص (مش نفسه «فاضي»). */
export async function readStockLog(): Promise<StockLogRow[] | undefined> {
  const rows = await readSavedList<StockLogRow>(STOCK_LOG_KEY).catch(() => undefined);
  return Array.isArray(rows) ? rows : undefined;
}

/**
 * **إضافة حركة للسجل — مرة واحدة.** نفس `id` أو نفس `client_id` ما بيتضافوش تاني، عشان إعادة
 * المحاولة أو الاعتماد مرتين ما تضاعفش الحركة.
 */
export function mergeStockLog(existing: StockLogRow[], incoming: StockLogRow[]): StockLogRow[] {
  const byId = new Set(existing.map((r) => r.id));
  const byClient = new Set(existing.map((r) => r.client_id).filter((x): x is string => !!x));
  const out = [...existing];
  for (const row of incoming) {
    if (!row?.product_id) continue;
    if (byId.has(row.id)) continue;
    if (row.client_id && byClient.has(row.client_id)) continue;
    byId.add(row.id);
    if (row.client_id) byClient.add(row.client_id);
    out.push({
      ...row,
      qty_before: r3(row.qty_before),
      qty_after: r3(row.qty_after),
    });
  }
  return out;
}

/** حركة الجرد زي ما بتتسجل: من رقم النظام لرقم العدّ. */
export function countLogRow(input: {
  id: string;
  productId: string;
  before: number;
  after: number;
  at?: string;
  clientId?: string | null;
  warehouseId?: string | null;
}): StockLogRow {
  return {
    id: input.id,
    product_id: input.productId,
    qty_before: r3(input.before),
    qty_after: r3(input.after),
    kind: "count",
    at: input.at ?? new Date().toISOString(),
    client_id: input.clientId ?? null,
    warehouse_id: input.warehouseId ?? null,
  };
}

/** كل حركة بتتحول لسطر تدقيق — نفس الشكل اللي «فحص الأرصدة» بيقراه. */
export function stockLogAsAuditRows(rows: StockLogRow[]): Array<{ product_id: string; qty_before: number; qty_after: number; kind: string; created_at: string }> {
  return (rows ?? []).map((r) => ({
    product_id: r.product_id,
    qty_before: Number(r.qty_before) || 0,
    qty_after: Number(r.qty_after) || 0,
    kind: r.kind,
    created_at: r.at,
  }));
}

/** مجموع حركات كل صنف من السجل. */
export function stockLogDeltas(rows: StockLogRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows ?? []) {
    if (!r?.product_id) continue;
    out.set(r.product_id, r3((out.get(r.product_id) ?? 0) + (Number(r.qty_after) || 0) - (Number(r.qty_before) || 0)));
  }
  return out;
}

/** حركات الجرد اللي في الطابور **واللي لسه مش في السجل** — عشان ما تتعدّش مرتين. */
export function queuedCountsNotInLog(
  queued: ReadonlyArray<{ clientId?: string; op?: string; args?: unknown }>,
  log: StockLogRow[],
): Array<{ clientId?: string; op?: string; args?: unknown }> {
  const logged = new Set((log ?? []).map((r) => r.client_id).filter((x): x is string => !!x));
  return (queued ?? []).filter((w) => w?.op === "stock_count" && !(w.clientId && logged.has(w.clientId)));
}

/** الحفظ: بيرجّع السجل اللي اتكتب فعلًا. */
export async function appendStockLog(userId: string, incoming: StockLogRow[]): Promise<StockLogRow[]> {
  if (!userId) throw new Error("no signed-in user: the stock movement is not saved");
  const existing = (await readStockLog()) ?? [];
  const merged = mergeStockLog(existing, incoming);
  const capped = merged.length > STOCK_LOG_MAX ? merged.slice(merged.length - STOCK_LOG_MAX) : merged;
  await writeOfflineEntryOnly(userId, STOCK_LOG_KEY, { data: capped, savedAt: Date.now() });
  return capped;
}
