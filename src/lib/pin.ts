/** Hash the app PIN so it is never stored as plain text. */
export async function hashPin(pin: string, userId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`mandoob:${userId}:${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * **محاولات الرقم السري بتتحفظ على الجهاز، مش في الشاشة.**
 *
 * كان العداد في حالة المكوّن: اقفل البرنامج وافتحه تاني، والعشر محاولات بتبقى صفر — يعني حد ماسك
 * الموبايل يقدر يجرّب أرقام بلا نهاية. دلوقتي العداد والوقت المتبقي في التخزين، فإعادة فتح البرنامج
 * بترجع لنفس الحالة.
 */
const GUARD_KEY = (userId: string) => `pin-guard-v1:${userId}`;
export const PIN_MAX_TRIES = 5;
export const PIN_WAIT_SECONDS = 30;

export interface PinGuard {
  /** المحاولات الخاطئة المتتالية بعد آخر انتظار. */
  fails: number;
  /** آخر لحظة مسموح فيها بالمحاولة (ms). 0 = مفيش انتظار. */
  until: number;
}

function writeGuard(userId: string, guard: PinGuard): void {
  try {
    localStorage.setItem(GUARD_KEY(userId), JSON.stringify(guard));
  } catch {
    // مساحة مش متاحة: الشاشة بتحمي الجلسة الحالية، وإعادة الفتح بتبدأ من جديد.
  }
}

/** حالة القفل من التخزين. انتظار خلص = عداد جديد من صفر. */
export function readPinGuard(userId: string, now: number = Date.now()): PinGuard {
  try {
    const raw = localStorage.getItem(GUARD_KEY(userId));
    if (!raw) return { fails: 0, until: 0 };
    const v = JSON.parse(raw) as Partial<PinGuard>;
    const fails = Math.max(0, Math.floor(Number(v.fails) || 0));
    const until = Math.max(0, Number(v.until) || 0);
    if (until && until <= now) return { fails: 0, until: 0 };
    return { fails, until };
  } catch {
    return { fails: 0, until: 0 };
  }
}

/** محاولة غلط: بتتسجل، ولو وصلت الحد بيتحط انتظار. */
export function recordPinFailure(userId: string, now: number = Date.now()): PinGuard {
  const prev = readPinGuard(userId, now);
  const fails = prev.fails + 1;
  const next: PinGuard =
    fails >= PIN_MAX_TRIES ? { fails: 0, until: now + PIN_WAIT_SECONDS * 1000 } : { fails, until: 0 };
  writeGuard(userId, next);
  return next;
}

/** فتح صح: العداد بيتمسح. */
export function clearPinFailures(userId: string): void {
  try {
    localStorage.removeItem(GUARD_KEY(userId));
  } catch {
    // مفيش حاجة متخزنة.
  }
}

/** الثواني الباقية على انتهاء الانتظار (0 = مفيش انتظار). */
export function pinWaitLeft(userId: string, now: number = Date.now()): number {
  const guard = readPinGuard(userId, now);
  return guard.until > now ? Math.ceil((guard.until - now) / 1000) : 0;
}
