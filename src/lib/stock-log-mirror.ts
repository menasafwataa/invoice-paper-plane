import { readOfflineEntry, writeOfflineEntry } from "./offline-cache";
import { currentUserId } from "./session";

/**
 * **سجل حركات المخزون على الجهاز** (٢٢ ديسمبر ٢٠٢٦).
 *
 * السجل كان بيتحفظ **لكل صنف على حدة** (`stock_movements:<id>`) وقت ما شاشته تتفتح، والنسخة
 * الاحتياطية بتقرا المفتاح العام `stock_movements` — اللي عمره ما بيتكتب. النتيجة: الجدول في
 * `missing` على كل جهاز، `complete` مستحيل يبقى true، والنسخة اليومية ما بتحفظش ملف أصلًا، وسجل
 * المخزون مش موجود أوفلاين.
 *
 * الدالة دي بتجمّع اللي السيرفر رجّعه في مفتاح واحد: صفوف السيرفر بس — مفيش صف بيتألّف هنا، فالسجل
 * ما يقدرش يقول حركة ما حصلتش.
 */
const KEY = "stock_movements";
/** آخر ٥٠٠٠ حركة. السجل تاريخ مش رصيد: الرصيد بيتحسب من `products.qty` زي ما هو. */
export const STOCK_LOG_CAP = 5000;

type Row = { id?: string | null; created_at?: string | null };

const newestFirst = (a: Row, b: Row) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""));

/** Merges what the server just returned into the device's log, newest first, no duplicates by id. */
export async function rememberStockLog(rows: Row[]): Promise<void> {
  try {
    const withIds = rows.filter((r) => r && r.id);
    if (!withIds.length) return;
    const uid = await currentUserId();
    if (!uid) return;
    const saved = await readOfflineEntry<Row[]>(KEY).catch(() => undefined);
    const byId = new Map<string, Row>();
    for (const r of Array.isArray(saved) ? saved : []) if (r?.id) byId.set(String(r.id), r);
    for (const r of withIds) byId.set(String(r.id), r);
    const merged = [...byId.values()].sort(newestFirst).slice(0, STOCK_LOG_CAP);
    await writeOfflineEntry(uid, KEY, { data: merged, savedAt: Date.now() } as never);
  } catch {
    // السجل مش سبب يوقف شاشة: اللي اتقرأ بيتعرض، والمرآة بتتكتب المرة الجاية.
  }
}
