import type { AppSettings } from "@/lib/types";
import { saveSettings } from "@/lib/data";
import { activeCompanyId } from "@/lib/scope";

/**
 * Settings are this phone's own preferences, so they are saved here first and sent when they can
 * be. Waiting on a request before saying "saved" turned a local preference into a failure the
 * moment the network was gone, and the message it showed («تعذر حفظ الإعدادات») said nothing
 * about which part failed or why.
 */
export type SettingsPatch = Partial<Omit<AppSettings, "user_id">>;

const key = (userId: string) => `mandoob-settings-pending:${userId}`;
/** الشركة اللي التغيير اتسجل فيها — بيتبعت عليها، مش على اللي شغالة وقت الإرسال. */
const companyKey = (userId: string) => `mandoob-settings-pending-company:${userId}`;
const memoryCompany = new Map<string, string | null>();

/**
 * نسخة في الذاكرة لكل تغيير لسه ما اتبعتش.
 *
 * التخزين ممكن يرفض (مساحة أو private mode)، وقبل كده كان الرفض بيبلع التغيير: الشاشة تقول
 * «اتحفظ» والسيرفر يفضل على القيمة القديمة. التغيير دلوقتي بيفضل في الذاكرة، فبيتبعت في نفس
 * الجلسة، والشاشة بتقول لو ما قدرش يحتفظ بيه للجلسة اللي بعدها.
 */
const memoryPending = new Map<string, SettingsPatch>();

export function readPendingSettings(userId: string): SettingsPatch | null {
  const memory = memoryPending.get(userId) ?? null;
  try {
    const raw = localStorage.getItem(key(userId));
    const stored = raw ? (JSON.parse(raw) as SettingsPatch) : null;
    if (!stored) return memory;
    return memory ? { ...stored, ...memory } : stored;
  } catch {
    return memory;
  }
}

/** Queues a change for the server. False means it is only in memory: it goes out this session but
 *  will not survive a restart, so the caller can say that instead of claiming it was saved. */
export function queueSettings(userId: string, patch: SettingsPatch): boolean {
  const merged = { ...(readPendingSettings(userId) ?? {}), ...patch };
  memoryPending.set(userId, merged);
  // الشركة اللي الحركة اتعملت فيها. لو لسه مفيش تغيير معلّق، بتتسجل من دلوقتي.
  const cid = activeCompanyId();
  if (cid) {
    memoryCompany.set(userId, cid);
    try {
      localStorage.setItem(companyKey(userId), cid);
    } catch {
      /* الذاكرة كفاية للجلسة دي */
    }
  }
  try {
    localStorage.setItem(key(userId), JSON.stringify(merged));
    return true;
  } catch {
    return false;
  }
}

/**
 * Drops the keys that just reached the server, leaving anything else still waiting.
 *
 * **بالقيمة مش بالاسم**: حفظين ورا بعض بسرعة (شبكة بطيئة) كانوا يبعتوا القيمة الأحدث ثم الأقدم،
 * والأقدم توصل الأخيرة، و`settle` يمسح المفتاح من الطابور لأن «اسمه» اتبعت — فالتغيير الجديد
 * يضيع من الاتنين. دلوقتي بيتشال بس المفتاح اللي **قيمته** هي اللي اتبعتت فعلاً؛ اللي اتغيّر في
 * النص فاضل في الطابور وبيتبعت تاني (١٨ ديسمبر ٢٠٢٦).
 */
export function settleSettings(userId: string, patch: SettingsPatch): void {
  const pending = readPendingSettings(userId);
  if (!pending) return;
  for (const k of Object.keys(patch)) {
    const sent = JSON.stringify((patch as Record<string, unknown>)[k] ?? null);
    const now = JSON.stringify((pending as Record<string, unknown>)[k] ?? null);
    if (sent === now) delete pending[k as keyof SettingsPatch];
  }
  try {
    if (Object.keys(pending).length === 0) {
      localStorage.removeItem(key(userId));
      localStorage.removeItem(companyKey(userId));
      memoryCompany.delete(userId);
    } else localStorage.setItem(key(userId), JSON.stringify(pending));
  } catch {
    // ignore
  }
  if (Object.keys(pending).length === 0) memoryPending.delete(userId);
  else memoryPending.set(userId, pending);
}

/**
 * طابور إرسال واحد لكل مستخدم: الحفظين اللي بيتزامنوا كانوا بيتبعتوا مع بعض، والأقدم توصل الأخيرة
 * على السيرفر. كل إرسال بيستنى اللي قبله.
 */
const inflight = new Map<string, Promise<boolean>>();

/** Sends what was saved with no connection. True when nothing is left waiting. */
export function flushSettings(userId: string): Promise<boolean> {
  const prev = inflight.get(userId) ?? Promise.resolve(true);
  const next = prev.catch(() => false).then(() => flushOnce(userId));
  inflight.set(userId, next);
  void next.finally(() => {
    if (inflight.get(userId) === next) inflight.delete(userId);
  });
  return next;
}

async function flushOnce(userId: string): Promise<boolean> {
  const pending = readPendingSettings(userId);
  if (!pending) return true;
  if (typeof navigator !== "undefined" && !navigator.onLine) return false;
  let companyId: string | null = memoryCompany.get(userId) ?? null;
  if (!companyId) {
    try {
      companyId = localStorage.getItem(companyKey(userId));
    } catch {
      companyId = null;
    }
  }
  try {
    await saveSettings(pending, companyId);
    settleSettings(userId, pending);
    return readPendingSettings(userId) === null;
  } catch {
    return false;
  }
}
