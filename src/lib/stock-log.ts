import { readSavedEntryNamed, writeOfflineEntryOnly } from "./offline-cache";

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

/**
 * سطور السجل من الجهاز، أو `undefined` لو السجل مش موجود خالص (مش نفسه «فاضي»).
 * `userId` بيتاخد من المستخدم اللي فاتح البرنامج، فالسجل بيتقرا من نسخته هو.
 */
export async function readStockLog(userId?: string): Promise<StockLogRow[] | undefined> {
  const uid = userId ?? (await lastUserIdSafe());
  if (!uid) return undefined;
  const entry = await readSavedEntryNamed<StockLogRow[]>(uid, STOCK_LOG_KEY).catch(() => undefined);
  const rows = entry?.data;
  return Array.isArray(rows) ? rows : undefined;
}

async function lastUserIdSafe(): Promise<string | undefined> {
  const { lastUserId } = await import("./offline-cache");
  const uid = await lastUserId().catch(() => null);
  return uid ?? undefined;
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

/**
 * **التقليم ما بيغيّرش مجموع الحركات** (٢١ ديسمبر ٢٠٢٦). لو السجل عدّى السقف، الأقدم بيتحوّل لسطر
 * **افتتاحي** لكل صنف بفرقه — مش بيتشال بالسكوت. من غير كده، تقليم السجل بيقلّل مجموع الحركات
 * والرصيد يبوظ من غير ما حد يعرف.
 */
export function trimStockLog(rows: StockLogRow[], max: number = STOCK_LOG_MAX): StockLogRow[] {
  const list = rows ?? [];
  const limit = Math.max(1, Math.floor(max));
  if (list.length <= limit) return list;
  // بنسيب مكان لسطور الافتتاحي اللي هتتعمل.
  const keepCount = Math.max(1, limit - 1);
  const dropped = list.slice(0, list.length - keepCount);
  const kept = list.slice(list.length - keepCount);
  const opening = new Map<string, { before: number; after: number; at: string }>();
  for (const r of dropped) {
    if (!r?.product_id) continue;
    const prev = opening.get(r.product_id);
    const delta = (Number(r.qty_after) || 0) - (Number(r.qty_before) || 0);
    if (!prev) opening.set(r.product_id, { before: 0, after: r3(delta), at: r.at });
    else opening.set(r.product_id, { before: prev.before, after: r3(prev.after + delta), at: prev.at });
  }
  const openingRows: StockLogRow[] = [...opening.entries()]
    .filter(([, v]) => Math.abs(v.after - v.before) > 0.0005)
    .map(([productId, v]) => ({
      id: `opening-${productId}`,
      product_id: productId,
      qty_before: r3(v.before),
      qty_after: r3(v.after),
      kind: "opening",
      at: v.at,
      client_id: null,
      warehouse_id: null,
    }));
  // سطر افتتاحي قديم لنفس الصنف بيتشال ويتحسب من الأول مع اللي اتشال.
  const keptWithoutOldOpening = kept.filter((r) => r.kind !== "opening" || !opening.has(r.product_id));
  return [...openingRows, ...keptWithoutOldOpening].slice(-limit);
}

/** الحفظ: بيرجّع السجل اللي اتكتب فعلًا (على القرص، مش في الذاكرة). */
export async function appendStockLog(userId: string, incoming: StockLogRow[]): Promise<StockLogRow[]> {
  if (!userId) throw new Error("no signed-in user: the stock movement is not saved");
  const existing = (await readStockLog(userId)) ?? [];
  const merged = trimStockLog(mergeStockLog(existing, incoming));
  await writeOfflineEntryOnly(userId, STOCK_LOG_KEY, { data: merged, savedAt: Date.now() });
  return merged;
}
