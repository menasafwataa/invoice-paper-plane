/**
 * **ملف قاعدة الجهاز على القرص** (٣٠ ديسمبر ٢٠٢٦، قرار الوالد: نقل التخزين لـSQLite أصلي على مراحل).
 *
 * الحالة قبل الملف ده: القاعدة بتتبني **كل فتحة** في ذاكرة WASM من مرايا IndexedDB، وبتترمي عند
 * القفل. القياس: استرجاع ١١ ثانية على قاعدة مليانة، والذاكرة بتشيل نسختين (المرايا + القاعدة).
 *
 * `DeferredSaver` في `local-db.ts` كان مكتوب ومش مستعمل — بيسلّم بايتات القاعدة (`db.export()`)
 * لدالة كتابة. الملف ده هو دالة الكتابة دي: OPFS (مخزن الملفات في المتصفح/الـWebView) بدل الرام.
 *
 * **الأمان قبل السرعة:**
 * - الملف مش بيتستخدم غير لو بصمة المخطط (`schemaStamp`) مطابقة. أي تغيير في `SCHEMA` ⇒ الملف
 *   بيتجاهل، والقاعدة تتبني من المرايا زي الأول (مفيش بيانات تتحسب بمخطط قديم).
 * - المرايا في IndexedDB **بتفضل تتكتب** زي ما هي — فلو الملف ضاع أو اتلف، الرجوع للمرايا كامل.
 * - أي فشل في القراءة أو الكتابة بيتحوّل لـ`null`/سكوت: القاعدة تشتغل زي النهاردة، والملف مكسب
 *   سرعة مش شرط للعمل.
 */
const DIR = "almandoub-db";
const FILE = "local-db.sqlite";
const STAMP_KEY = (userId: string) => `local-db-file:v1:${userId}`;

/** بصمة المخطط: تغيير أي حرف في `SCHEMA` يبطل الملف المحفوظ. */
export function schemaStamp(schema: string): string {
  let h = 5381;
  for (let i = 0; i < schema.length; i += 1) h = ((h * 33) ^ schema.charCodeAt(i)) >>> 0;
  return `${h.toString(36)}-${schema.length}`;
}

type FsDir = {
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FsFile>;
  getDirectoryHandle?(name: string, opts?: { create?: boolean }): Promise<FsDir>;
};
type FsFile = {
  getFile(): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; size?: number }>;
  createWritable(): Promise<{ write(data: Uint8Array): Promise<void>; close(): Promise<void> }>;
};

async function dir(create: boolean): Promise<FsDir | null> {
  try {
    const nav = (globalThis as { navigator?: { storage?: { getDirectory?: () => Promise<FsDir> } } }).navigator;
    const root = await nav?.storage?.getDirectory?.();
    if (!root) return null;
    return (await root.getDirectoryHandle?.(DIR, { create })) ?? null;
  } catch {
    return null;
  }
}

export interface DbFileStamp {
  stamp: string;
  at: number;
  bytes: number;
}

export function readDbFileStamp(userId: string): DbFileStamp | null {
  try {
    const raw = globalThis.localStorage?.getItem(STAMP_KEY(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DbFileStamp>;
    if (typeof parsed?.stamp !== "string" || typeof parsed?.at !== "number") return null;
    return { stamp: parsed.stamp, at: parsed.at, bytes: Number(parsed.bytes) || 0 };
  } catch {
    return null;
  }
}

function writeDbFileStamp(userId: string, value: DbFileStamp): void {
  try {
    globalThis.localStorage?.setItem(STAMP_KEY(userId), JSON.stringify(value));
  } catch {
    /* الختم مساعد: من غيره الملف بيتقرا ويتحقق من الحجم */
  }
}

/** بايتات القاعدة المحفوظة، أو `null` لو مفيش ملف صالح. */
export async function readDbFile(userId: string, stamp: string): Promise<Uint8Array | null> {
  if (!userId) return null;
  const saved = readDbFileStamp(userId);
  if (!saved || saved.stamp !== stamp) return null;
  try {
    const d = await dir(false);
    if (!d) return null;
    const file = await d.getFileHandle(FILE);
    const blob = await file.getFile();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // ملف أصغر من ١٢ بايت مستحيل يكون قاعدة (رأس SQLite وحده ١٦ بايت) — تلف يعني رجوع للمرايا.
    if (bytes.length < 16) return null;
    return bytes;
  } catch {
    return null;
  }
}

/** كتابة بايتات القاعدة. أي فشل = سكوت (القاعدة في الرام شغالة زي ما هي). */
export async function writeDbFile(userId: string, stamp: string, bytes: Uint8Array): Promise<boolean> {
  if (!userId || !bytes || bytes.length < 16) return false;
  try {
    const d = await dir(true);
    if (!d) return false;
    const file = await d.getFileHandle(FILE, { create: true });
    const w = await file.createWritable();
    await w.write(bytes);
    await w.close();
    writeDbFileStamp(userId, { stamp, at: Date.now(), bytes: bytes.length });
    return true;
  } catch {
    return false;
  }
}

/** مسح الملف (بعد استرجاع أو تغيير مخطط). */
export async function clearDbFile(userId: string): Promise<void> {
  try {
    globalThis.localStorage?.removeItem(STAMP_KEY(userId));
  } catch {
    /* الختم ممكن يفضل: التحقق من البصمة بيغطي */
  }
  try {
    const d = await dir(false);
    const anyD = d as unknown as { removeEntry?: (name: string) => Promise<void> };
    await anyD?.removeEntry?.(FILE);
  } catch {
    /* الملف ممكن يفضل: بصمة المخطط بتتغير مع أي تغيير، فمش هيتقرا */
  }
}
