import { readOfflineEntry, removeOfflineEntry, writeOfflineEntry } from "./offline-cache";

export const LOCAL_DB_READY_KEY = "local-db:ready:v1";
export const LOCAL_DB_BLOCKED_KEY = "local-db:blocked:v1";

export async function localDbReady(userId: string): Promise<boolean> {
  const entry = await readOfflineEntry<{ version?: number }>(LOCAL_DB_READY_KEY).catch(() => undefined);
  return Boolean(entry && typeof entry === "object" && entry.version);
}

export async function localDbBlocked(userId: string): Promise<boolean> {
  const entry = await readOfflineEntry<{ version?: number }>(LOCAL_DB_BLOCKED_KEY).catch(() => undefined);
  return Boolean(entry && typeof entry === "object" && entry.version);
}

/**
 * **علامة «القاعدة جاهزة» بتتشال بعد الاسترجاع** (٢٨ ديسمبر ٢٠٢٦): العلامة بتقول «القاعدة دي مبنية
 * من البيانات الحالية»، وبعد استرجاع استبدل البيانات ده مش صحيح. شيلها = البناء يحصل تاني من الملف
 * المسترجع بدل ما قاعدة قديمة تفضل تخدم الشاشات.
 */
export async function clearLocalDbReady(userId: string): Promise<void> {
  await removeOfflineEntry(userId, LOCAL_DB_READY_KEY).catch(() => false);
}

export async function markLocalDbBlocked(
  userId: string,
  info: { reason: "diffs" | "error"; diffs?: number },
): Promise<void> {
  if (!userId) return;
  await writeOfflineEntry(userId, LOCAL_DB_BLOCKED_KEY, {
    data: { version: 1, at: Date.now(), reason: info.reason, diffs: info.diffs ?? 0 },
    savedAt: Date.now(),
  }).catch(() => undefined);
}
