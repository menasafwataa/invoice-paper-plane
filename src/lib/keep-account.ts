/**
 * تذكير حفظ الحساب: بعد أسبوع من أول استخدام، البرنامج بيقول للمستخدم إن بياناته مربوطة بالجهاز
 * وإنه لازم يربط بريد (أو رقم) عشان ما يضيعهاش لو غيّر الموبايل أو مسح البرنامج.
 *
 * في البرنامج بس: مفيش SMS ولا واتساب ولا أي قناة بفلوس. ومابيمنعش أي شغل، وبيتقفل، ويرجع تاني
 * بعد كام يوم لو لسه ما ربطش.
 */
export const ASK_AFTER_DAYS = 7;
/** بعد ما يقفله، يرجع تاني بعد المدة دي لو لسه ما ربطش. */
export const ASK_AGAIN_DAYS = 3;

const DAY = 24 * 60 * 60 * 1000;

export function shouldAskForContact(args: {
  now: number;
  /** أول مرة فتح البرنامج على الجهاز (ms), أو null لو لسه ما اتسجلتش. */
  firstOpenAt: number | null;
  /** آخر مرة قال «بعدين» (ms). */
  dismissedAt: number | null;
  /** عنده بريد أو رقم مربوط بالحساب. */
  hasContact: boolean;
}): boolean {
  if (args.hasContact) return false;
  if (args.firstOpenAt === null) return false;
  if (args.now - args.firstOpenAt < ASK_AFTER_DAYS * DAY) return false;
  if (args.dismissedAt !== null && args.now - args.dismissedAt < ASK_AGAIN_DAYS * DAY) return false;
  return true;
}

const firstKey = (userId: string) => `account-first-open:${userId}`;
const dismissedKey = (userId: string) => `account-ask-dismissed:${userId}`;

/** أول مرة يفتح البرنامج على الجهاز، محفوظة مرة واحدة. */
export function noteFirstOpen(userId: string, now = Date.now()): number {
  try {
    const raw = localStorage.getItem(firstKey(userId));
    if (raw) {
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0) return n;
    }
    localStorage.setItem(firstKey(userId), String(now));
    return now;
  } catch {
    return now;
  }
}

export function readFirstOpen(userId: string): number | null {
  try {
    const n = Number(localStorage.getItem(firstKey(userId)));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function readDismissed(userId: string): number | null {
  try {
    const n = Number(localStorage.getItem(dismissedKey(userId)));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function dismissAsk(userId: string, now = Date.now()): void {
  try {
    localStorage.setItem(dismissedKey(userId), String(now));
  } catch {
    /* a device that cannot remember the dismissal asks again next open; that is the safe way to fail */
  }
}
