/**
 * **صف واحد بالمعرّف — دي كل الكتابة** (٢٨ ديسمبر ٢٠٢٦).
 *
 * مفيش دالة هنا بتاخد `rows[]` وبتكتبها مكان قايمة. اللي بيضاف: `put` صف، و`remove` معرّف. الصفوف
 * اللي مش مذكورة **ما بتتلمسش** — فمفيش كتابة تقدر «تنقص» اللي على الجهاز.
 */
import { LISTS, RECORDS, listKey, openStore, recordKey, tx } from "./db";

export interface StoredRecord<T = unknown> {
  key: string;
  entity: string;
  id: string;
  row: T;
  savedAt: number;
  rev: number;
}

const now = () => Date.now();

/** صف واحد. بيرجّع `false` لو المخزن مش متاح (بيئة بلا IndexedDB). */
export async function put<T extends { id?: string | null }>(entity: string, row: T): Promise<boolean> {
  const id = String(row?.id ?? "");
  if (!entity || !id) return false;
  const db = await openStore();
  if (!db) return false;
  const existing = await get<T>(entity, id);
  const rec: StoredRecord<T> = {
    key: recordKey(entity, id),
    entity,
    id,
    row,
    savedAt: now(),
    rev: (existing?.rev ?? 0) + 1,
  };
  const ok = await tx(db, [RECORDS, LISTS], "readwrite", (t) => {
    t.objectStore(RECORDS).put(rec);
    // الفهرس: المعرّف بيتضاف مرة واحدة، وما بيتشالش من الفهرس هنا.
    const store = t.objectStore(LISTS);
    const req = store.get(listKey(entity, "all"));
    req.onsuccess = () => {
      const cur = (req.result as { ids?: string[] } | undefined)?.ids ?? [];
      if (!cur.includes(id)) store.put({ key: listKey(entity, "all"), ids: [...cur, id] });
    };
  });
  return ok !== null;
}

/** تعديل جزئي على صف واحد — الحقول اللي مش مذكورة بتفضل زي ما هي. */
export async function patch<T extends { id?: string | null }>(
  entity: string,
  id: string,
  fields: Partial<T>,
): Promise<boolean> {
  const current = await get<T>(entity, id);
  if (!current) return false;
  return put(entity, { ...current.row, ...fields } as T & { id?: string | null });
}

/** صف واحد بالمعرّف. */
export async function get<T = unknown>(entity: string, id: string): Promise<StoredRecord<T> | null> {
  const db = await openStore();
  if (!db) return null;
  const out = await tx<StoredRecord<T>>(db, [RECORDS], "readonly", (t) =>
    t.objectStore(RECORDS).get(recordKey(entity, id)),
  );
  return (out as StoredRecord<T> | null) ?? null;
}

/** حذف صف واحد بالمعرّف — وبس. مفيش «احذف كل اللي مش في القايمة». */
export async function remove(entity: string, id: string): Promise<boolean> {
  const db = await openStore();
  if (!db) return false;
  const ok = await tx(db, [RECORDS, LISTS], "readwrite", (t) => {
    t.objectStore(RECORDS).delete(recordKey(entity, id));
    const store = t.objectStore(LISTS);
    const req = store.get(listKey(entity, "all"));
    req.onsuccess = () => {
      const cur = (req.result as { ids?: string[] } | undefined)?.ids ?? [];
      if (cur.includes(id)) store.put({ key: listKey(entity, "all"), ids: cur.filter((x) => x !== id) });
    };
  });
  return ok !== null;
}

/** كل صفوف كيان: من الفهرس، والصفوف بتتقرا واحد واحد. */
export async function all<T = unknown>(entity: string): Promise<T[]> {
  const db = await openStore();
  if (!db) return [];
  const ids = await idsOf(entity);
  const out: T[] = [];
  for (const id of ids) {
    const rec = await get<T>(entity, id);
    if (rec) out.push(rec.row);
  }
  return out;
}

/** معرّفات الكيان من الفهرس — أرخص من قراءة الصفوف. */
export async function idsOf(entity: string, listName = "all"): Promise<string[]> {
  const db = await openStore();
  if (!db) return [];
  const out = await tx<{ ids?: string[] }>(db, [LISTS], "readonly", (t) =>
    t.objectStore(LISTS).get(listKey(entity, listName)),
  );
  return (out as { ids?: string[] } | null)?.ids ?? [];
}

/** عدد الصفوف من الفهرس — بلا قراءة صف واحد. */
export async function count(entity: string, listName = "all"): Promise<number> {
  return (await idsOf(entity, listName)).length;
}
