/**
 * **المخزن الواحد: اتصال واحد، ومخازن تلاتة** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد: «مكان واحد لكل حقيقة»).
 *
 * - `records`: صف واحد لكل معرّف (`<entity>|<id>`). مفيش قايمة هنا.
 * - `lists`: فهرس معرّفات لكل قايمة (`<entity>|<listName>` → `ids[]`). **معرّفات بس، مش نسخ صفوف.**
 * - `meta`: علامات (الترحيل، الإصدار).
 *
 * كل الكتابة هنا **صف واحد** أو **معرّف واحد في فهرس**. مفيش دالة بتكتب قايمة صفوف — وده اللي
 * بيمنع «القايمة الأقصر» من إنها توجد أصلًا.
 */
export const STORE_DB = "mandoob-store";
export const STORE_VERSION = 1;
export const RECORDS = "records";
export const LISTS = "lists";
export const META = "meta";

let opening: Promise<IDBDatabase | null> | null = null;

/** يفتح القاعدة مرة واحدة؛ في بيئة بلا IndexedDB بيرجّع `null` (الاختبارات والـSSR). */
export function openStore(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (opening) return opening;
  opening = new Promise<IDBDatabase | null>((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(STORE_DB, STORE_VERSION);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(RECORDS)) {
        const s = db.createObjectStore(RECORDS, { keyPath: "key" });
        s.createIndex("entity", "entity", { unique: false });
      }
      if (!db.objectStoreNames.contains(LISTS)) db.createObjectStore(LISTS, { keyPath: "key" });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: "key" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return opening;
}

/** إعادة الفتح بعد مسح (اختبارات / «حذف بياناتي»). */
export function resetStoreConnection(): void {
  opening = null;
}

export const recordKey = (entity: string, id: string): string => `${entity}|${id}`;
export const listKey = (entity: string, listName: string): string => `${entity}|${listName}`;

export function tx<T>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  run: (t: IDBTransaction) => IDBRequest<T> | void,
): Promise<T | null> {
  return new Promise((resolve) => {
    let request: IDBRequest<T> | void;
    let t: IDBTransaction;
    try {
      t = db.transaction(stores, mode);
      request = run(t);
    } catch {
      resolve(null);
      return;
    }
    let value: T | null = null;
    if (request) request.onsuccess = () => { value = request.result; };
    t.oncomplete = () => resolve(value);
    t.onerror = () => resolve(null);
    t.onabort = () => resolve(null);
  });
}
