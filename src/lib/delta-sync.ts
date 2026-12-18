import { supabase } from "@/integrations/supabase/client";
import { readSavedListLoose } from "./offline-cache";
import type { Invoice } from "./types";

/**
 * مزامنة الفرق بدل تنزيل التاريخ كله.
 *
 * ليه: كل شاشة بتقرا الفواتير (الأرصدة، التقارير، الإعدادات) كانت بتعمل قراءة كاملة للتاريخ —
 * ٢٠ ميجا على حساب مينا، على ٦ كيلو/ث — مع كل تنقلة. الشاشة بترسم من الجهاز فمش بتستنى، لكن
 * الرابط بيفضل مشغول والبرنامج كله يتقل (مينا، ١٨ ديسمبر ٢٠٢٦).
 *
 * الفكرة: العدّاد الخفيف هو اللي بيقول «فيه جديد ولا لأ».
 * 1. `count` على السيرفر (طلب صغير، بضع مئات بايت). لو مساوي لعدد اللي على الجهاز ومفيش صف جديد
 *    بعد العلامة، مفيش أي تنزيل — دي الحالة العادية في يوم شغل.
 * 2. لو فيه فرق: ننزّل الصفوف اللي بعد العلامة بس (مع هامش أمان للي بيتسجل بتاريخ قديم).
 * 3. لو العدّاد لسه مش مطابق بعد الدمج: فيه حذف — نقرا الـids بس ونشيل اللي اتشال.
 * 4. لو لسه مش مطابق: نرجع للقراءة الكاملة (اللي موجودة أصلًا) — من غير ما نعلّق شاشة.
 *
 * قواعد ثابتة:
 * - العلامة والعدد بيتخزنوا على الجهاز لكل مستخدم.
 * - الهامش: أي صف بيتسجل بتاريخ أقدم من العلامة (فاتورة بتاريخ سابق) لازم يتنزّل، فبنسأل من
 *   (العلامة − الهامش).
 * - الحذف ممنوع يفضل مخفي: أي اختلاف في العدّاد بيوصل لمقارنة ids.
 */

/**
 * هامش السؤال قبل العلامة — **بس** لما نستخدم `created_at`.
 *
 * `created_at` في البرنامج ده هو تاريخ الفاتورة، مش وقت كتابتها (الاستيراد بيكتب
 * `coalesce(r.created_at, now())`، فالفواتير المؤجلة عادية). فمع `created_at` لازم نسأل من قبله.
 * مع `updated_at` الهامش صفر: أي تعديل أو إضافة بيبان في العلامة نفسها.
 */
export const DELTA_MARGIN_MS = 0;

/** أقصى عدد صفوف نعتبره «فرق» قبل ما نرجّع للقراءة الكاملة. */
export const DELTA_MAX_ROWS = 2000;

export interface DeltaMark {
  /** آخر قيمة للعلامة اتنزّلت (ISO). */
  since: string;
  /** العمود اللي العلامة مبنية عليه: `updated_at` لما يكون موجود، وإلا `created_at`. */
  col: "updated_at" | "created_at";
  /** عدد الصفوف اللي على الجهاز وقت العلامة. */
  count: number;
}

const markKey = (userId: string, table: string) => `delta-mark:v1:${userId}:${table}`;

export function readDeltaMark(userId: string, table: string): DeltaMark | null {
  try {
    const raw = localStorage.getItem(markKey(userId, table));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DeltaMark | null;
    if (!parsed || typeof parsed.since !== "string" || typeof parsed.count !== "number") return null;
    if (parsed.col !== "updated_at" && parsed.col !== "created_at") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeDeltaMark(userId: string, table: string, mark: DeltaMark): void {
  try {
    localStorage.setItem(markKey(userId, table), JSON.stringify(mark));
  } catch {
    /* مش قادر يفتكر: المرة الجاية بتنزّل الكل، وده مش خطأ */
  }
}

export function clearDeltaMark(userId: string, table: string): void {
  try {
    localStorage.removeItem(markKey(userId, table));
  } catch {
    /* لا شيء */
  }
}

/**
 * هل العمود موجود على الجدول؟ (الميجريشن ممكن تكون لسه ما اتنفذتش عند عميل.)
 *
 * السؤال نفسه طلب صغير جدًا (`limit 1` على العمود)، وبيتسأل مرة واحدة في الرحلة وبيتخزن.
 */
const columnCache = new Map<string, boolean>();

/** للاختبارات: العمود اللي اتسأل عنه مرة واحدة في الرحلة. */
export function resetDeltaCaches(): void {
  columnCache.clear();
}
async function hasColumn(table: string, column: string): Promise<boolean> {
  const key = `${table}.${column}`;
  const cached = columnCache.get(key);
  if (cached !== undefined) return cached;
  try {
    const { error } = await supabase.from(table as never).select(column).limit(1);
    const missing =
      !!error && (error.code === "42703" || /column .* does not exist|could not find the .* column/i.test(String(error.message ?? "")));
    columnCache.set(key, !missing);
    return !missing;
  } catch {
    return false;
  }
}

/**
 * العدّاد من السيرفر: طلب `head` صغير، من غير أي صفوف.
 *
 * المندوب بيشوف مستنداته هو بس، فعدّاده لازم يتفلتر بنفس الطريقة (`created_by`) — وإلا عدّاد
 * الشركة والقايمة المفلترة ما يتطابقوش أبدًا، والفرق يرجع للقراءة الكاملة كل مرة.
 */
async function serverCount(table: string, signal?: AbortSignal, onlyCreatedBy?: string | null): Promise<number | null> {
  try {
    let query = supabase.from(table as never).select("id", { count: "exact", head: true });
    if (onlyCreatedBy) query = query.eq("created_by", onlyCreatedBy);
    if (signal) query = query.abortSignal(signal);
    const { count, error } = await query;
    if (error) return null;
    return typeof count === "number" ? count : null;
  } catch {
    return null;
  }
}

/** الصفوف الجديدة بعد (العلامة − الهامش). */
async function rowsSince<T>(
  table: string,
  cols: string,
  col: "updated_at" | "created_at",
  sinceIso: string,
  signal?: AbortSignal,
  onlyCreatedBy?: string | null,
): Promise<T[] | null> {
  try {
    let query = supabase
      .from(table as never)
      .select(cols)
      .gt(col, sinceIso)
      .order(col, { ascending: true })
      .limit(DELTA_MAX_ROWS);
    if (onlyCreatedBy) query = query.eq("created_by", onlyCreatedBy);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) return null;
    return (data ?? []) as unknown as T[];
  } catch {
    return null;
  }
}

/** الـids اللي على السيرفر — للمقارنة لما يبقى فيه حذف. */
async function serverIds(table: string, signal?: AbortSignal): Promise<Set<string> | null> {
  try {
    let query = supabase.from(table as never).select("id").limit(50000);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) return null;
    const out = new Set<string>();
    for (const row of (data ?? []) as Array<{ id?: string }>) if (row?.id) out.add(row.id);
    return out;
  } catch {
    return null;
  }
}

/** آخر قرار اتاخد في المزامنة، للفحص على الجهاز: ليه نزّل كامل أو فرق. */
export interface DeltaDiag {
  at: number;
  kind: string;
  reason?: string;
  col?: string;
  saved: number;
  count?: number | null;
  fresh?: number;
  added?: number;
  removed?: number;
}

function diag(entry: DeltaDiag): void {
  try {
    localStorage.setItem("delta-diag:v1", JSON.stringify(entry));
  } catch {
    /* تشخيص فقط */
  }
}

export type DeltaOutcome<T> =
  | { kind: "unchanged"; rows: T[]; bytes: 0 }
  | { kind: "merged"; rows: T[]; added: number; removed: number }
  | { kind: "full"; reason: string };

/**
 * بيحاول يجيب الفرق. بيرجّع `full` لما الفرق مش ممكن أو مش مضمون — وساعتها اللي بينادي بيعمل
 * القراءة الكاملة زي ما هي، فمفيش أي طريق بيخلّي القايمة ناقصة.
 */
export async function invoicesDelta(
  userId: string,
  saved: Invoice[],
  signal?: AbortSignal,
  /** المندوب: عدّاده وصفحه على مستنداته هو بس. */
  onlyCreatedBy?: string | null,
): Promise<DeltaOutcome<Invoice>> {
  if (!userId) return { kind: "full", reason: "no-user" };
  if (!saved.length) return { kind: "full", reason: "no-copy" };
  /**
   * من غير `updated_at` مفيش فرق خالص — قراءة كاملة زي النهاردة.
   *
   * `created_at` هنا تاريخ الفاتورة نفسه، مش وقت كتابتها (الاستيراد بيكتب
   * `coalesce(r.created_at, now())`، والبرنامج بيسمح بتاريخ قديم). أي هامش على `created_at` معناه
   * إن فاتورة اتسجلت بتاريخ أقدم من الهامش **ما تنزلش أبدًا** — قايمة ناقصة وأرقام غلط. والهامش
   * الكبير (سنة) بيبقى قراءة كاملة بزيادة تعقيد. فالقرار: عمود `updated_at` أو مفيش فرق.
   */
  if (!(await hasColumn("invoices", "updated_at"))) {
    diag({ at: Date.now(), kind: "full", reason: "no-updated-at", saved: saved.length });
    return { kind: "full", reason: "no-updated-at" };
  }
  const col = "updated_at" as const;
  const mark = readDeltaMark(userId, "invoices");
  // علامة قديمة مبنية على created_at مش صالحة: قراءة كاملة مرة واحدة وعلامة جديدة.
  if (!mark || mark.col !== col) return { kind: "full", reason: "no-mark" };

  const count = await serverCount("invoices", signal, onlyCreatedBy);
  if (count === null) {
    diag({ at: Date.now(), kind: "full", reason: "no-count", col, saved: saved.length });
    return { kind: "full", reason: "no-count" };
  }

  const sinceIso = mark.since;
  const fresh = await rowsSince<Invoice>("invoices", "*", col, sinceIso, signal, onlyCreatedBy);
  if (fresh === null) {
    diag({ at: Date.now(), kind: "full", reason: "delta-failed", col, saved: saved.length, count });
    return { kind: "full", reason: "delta-failed" };
  }

  const byId = new Map(saved.map((row) => [row.id, row]));
  let added = 0;
  for (const row of fresh) {
    if (!byId.has(row.id)) added += 1;
    byId.set(row.id, row);
  }
  let rows = [...byId.values()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

  diag({ at: Date.now(), kind: "eval", col, saved: saved.length, count, fresh: fresh.length, added });
  if (added === 0 && fresh.length === 0 && rows.length === count) {
    // مفيش جديد **ومفيش صف اتغيّر** ومفيش حذف: صفر بايت غير العدّاد.
    //
    // `fresh.length === 0` شرط أساسي: صف اتعدّل (سعر/كمية) بيوصل في `fresh` بنفس الـid، ف`added`
    // بيفضل صفر والعدد زي ما هو — والنسخة القديمة كانت بترجّع «مفيش تغيير» وتسيب التعديل على الجهاز
    // القديم للأبد.
    return { kind: "unchanged", rows, bytes: 0 };
  }

  if (rows.length > count) {
    diag({ at: Date.now(), kind: "eval", col, saved: saved.length, count, fresh: fresh.length, added });
    // فيه صفوف على الجهاز مش على السيرفر (اتشالت): الـids بتقول مين.
    const ids = await serverIds("invoices", signal);
    if (!ids) return { kind: "full", reason: "ids-failed" };
    const before = rows.length;
    rows = rows.filter((row) => ids.has(row.id));
    const removed = before - rows.length;
    if (rows.length !== count) return { kind: "full", reason: "count-mismatch" };
    return { kind: "merged", rows, added, removed };
  }

  if (rows.length < count) {
    // السيرفر عنده أكتر من اللي وصلنا: الفرق أكبر من صفحة واحدة، أو فيه صفوف أقدم من العلامة.
    return { kind: "full", reason: "server-ahead" };
  }

  return { kind: "merged", rows, added, removed: 0 };
}

/** العلامة الجديدة بعد قراءة كاملة أو مزامنة فرق ناجحة. */
export async function stampDeltaMark(
  userId: string,
  table: string,
  rows: Array<{ created_at?: string | null; updated_at?: string | null }>,
  serverTotal?: number | null,
): Promise<void> {
  if (!(await hasColumn(table, "updated_at"))) return;
  const col = "updated_at" as const;
  let newest = "";
  for (const row of rows) {
    const at = String((col === "updated_at" ? row.updated_at : row.created_at) ?? "");
    if (at && at > newest) newest = at;
  }
  if (!newest) return;
  writeDeltaMark(userId, table, { since: newest, col, count: typeof serverTotal === "number" ? serverTotal : rows.length });
}

/** للاختبارات: النسخة المحفوظة على الجهاز لنفس المستخدم. */
export async function savedInvoices(): Promise<Invoice[]> {
  const rows = await readSavedListLoose<Invoice>("invoices").catch(() => undefined);
  return Array.isArray(rows) ? rows : [];
}

/**
 * نفس قرار `invoicesDelta` لبنود الفواتير.
 *
 * البنود هي الـ١٤ ميجا: قراءة كاملة كل مرة على ٦ كيلو/ث = ساعة. والبنود بتتغيّر مع تعديل الفاتورة،
 * فعلامة الوقت لازم تكون `updated_at` (نفس العمود اللي على الجدول من ميجريشن الـdelta).
 *
 * **الحارس اللي بيمنع الغلط**: لو العمود مش موجود، أو العدّاد مش راجع، أو الفرق فشل، أو الأرقام مش
 * متطابقة — `full` والقراءة الكاملة زي النهاردة. البطء أهون من بند ناقص.
 */
export async function itemsDelta<T extends { id: string }>(
  userId: string,
  saved: T[],
  signal?: AbortSignal,
): Promise<DeltaOutcome<T>> {
  if (!userId) return { kind: "full", reason: "no-user" };
  if (!saved.length) return { kind: "full", reason: "no-copy" };
  if (!(await hasColumn("invoice_items", "updated_at"))) return { kind: "full", reason: "no-updated-at" };
  const col = "updated_at" as const;
  const mark = readDeltaMark(userId, "invoice_items");
  if (!mark || mark.col !== col) return { kind: "full", reason: "no-mark" };

  const count = await serverCount("invoice_items", signal);
  if (count === null) return { kind: "full", reason: "no-count" };

  const fresh = await rowsSince<T>("invoice_items", "*", col, mark.since, signal);
  if (fresh === null) return { kind: "full", reason: "delta-failed" };

  const byId = new Map(saved.map((row) => [row.id, row]));
  let added = 0;
  for (const row of fresh) {
    if (!byId.has(row.id)) added += 1;
    byId.set(row.id, row);
  }
  let rows = [...byId.values()];

  // مفيش جديد **ومفيش صف اتغيّر** ومفيش حذف.
  if (added === 0 && fresh.length === 0 && rows.length === count) return { kind: "unchanged", rows, bytes: 0 };

  if (rows.length > count) {
    const ids = await serverIds("invoice_items", signal);
    if (!ids) return { kind: "full", reason: "ids-failed" };
    const before = rows.length;
    rows = rows.filter((row) => ids.has(row.id));
    if (rows.length !== count) return { kind: "full", reason: "count-mismatch" };
    return { kind: "merged", rows, added, removed: before - rows.length };
  }
  if (rows.length < count) return { kind: "full", reason: "server-ahead" };
  return { kind: "merged", rows, added, removed: 0 };
}
