/**
 * **الكتابة الجماعية: الاستيراد بس، وبمفتاح من النوع** (٢٨ ديسمبر ٢٠٢٦).
 *
 * `ImportCapability` مش ممكن تتعمل بره الملف ده — مش تحذير في التعليق، مستحيل في الأنواع. أي كود
 * تاني عايز يكتب أكتر من صف بيدوّر على الدالة دي ويلاقي نفسه محتاج مفتاح ما يقدرش يعمله.
 *
 * وفوق كده: **الرفض وقت التشغيل** لو حد لقى طريقة يعدّي المفتاح غلط — بيتسجل `[store-refuse]`.
 */
import { LISTS, RECORDS, listKey, openStore, recordKey, tx } from "./db";

declare const importOnly: unique symbol;

/** مفتاح الاستيراد. النوع ده ما ليهوش قيمة غير اللي `importRows` بتعمله جوه الملف ده. */
export type ImportCapability = { readonly [importOnly]: true };

const CAPS = new WeakSet<object>();

/** المفتاح الوحيد اللي بيتبعت للاستيراد — بيتعمل هنا وبس. */
export function importCapability(): ImportCapability {
  const cap = Object.freeze({}) as ImportCapability;
  CAPS.add(cap);
  return cap;
}

const isCap = (cap: unknown): cap is ImportCapability => !!cap && typeof cap === "object" && CAPS.has(cap as object);

export interface ImportReport {
  entity: string;
  written: number;
  refused: boolean;
}

/**
 * استيراد صفوف: الاستخدام الوحيد المسموح للكتابة الجماعية (استرجاع نسخة، ترحيل أول مرة).
 * بيكتب صف صف — فلو قطع في النص، اللي اتكتب بيفضل مكتوب ومفيش صف بيتشال.
 */
export async function importRows<T extends { id?: string | null }>(
  entity: string,
  rows: T[],
  cap: ImportCapability,
  onProgress?: (done: number, total: number) => void,
): Promise<ImportReport> {
  if (!isCap(cap)) {
    console.warn(`[store-refuse] bulk write to ${entity} without an import capability (${rows.length} rows)`);
    return { entity, written: 0, refused: true };
  }
  const db = await openStore();
  if (!db) return { entity, written: 0, refused: false };
  const ids: string[] = [];
  let written = 0;
  for (const row of rows) {
    const id = String(row?.id ?? "");
    if (!id) continue;
    ids.push(id);
    const ok = await tx(db, [RECORDS], "readwrite", (t) =>
      t.objectStore(RECORDS).put({ key: recordKey(entity, id), entity, id, row, savedAt: Date.now(), rev: 1 }),
    );
    if (ok !== null) written += 1;
    onProgress?.(written, rows.length);
  }
  // الفهرس مرة واحدة في الآخر: بيضيف المعرّفات، وما بيشيلش حاجة موجودة.
  await tx(db, [LISTS], "readwrite", (t) => {
    const store = t.objectStore(LISTS);
    const req = store.get(listKey(entity, "all"));
    req.onsuccess = () => {
      const cur = (req.result as { ids?: string[] } | undefined)?.ids ?? [];
      const set = new Set(cur);
      for (const id of ids) set.add(id);
      store.put({ key: listKey(entity, "all"), ids: [...set] });
    };
  });
  return { entity, written, refused: false };
}
