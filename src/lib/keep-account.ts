/**
 * تذكير حفظ الحساب: البرنامج بيقول للمستخدم إن بياناته على الجهاز ده بس، وإنه لازم يربط بريد (أو
 * رقم) عشان ما يضيعهاش لو غيّر الموبايل أو مسح البرنامج.
 *
 * بيظهر من أول فتح، مش بعد أسبوع: اللي شغال من غير حساب بيخسر شغله في اللحظة اللي الجلسة تضيع،
 * مش بعد سبع ليال. وبيتقفل بزر واحد، ويرجع تاني بعد كام يوم لو لسه ما ربطش.
 *
 * في البرنامج بس: مفيش SMS ولا واتساب ولا أي قناة بفلوس. ومابيمنعش أي شغل.
 */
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
  /**
   * فيه شغل حقيقي على الجهاز (فاتورة واحدة على الأقل).
   *
   * اللي لسه ماعملش حاجة، مفيش حاجة تتقاله عليها. أول ما يبقى عنده شغل، التنبيه بيظهر على طول —
   * مش بعد أسبوع — لأن ده الشغل اللي بيضيع لو الجلسة ضاعت.
   */
  hasDocuments?: boolean;
  /** المستخدم قال «ما تشوفهاش تاني»: مفيش سؤال تاني. */
  neverAsk?: boolean;
}): boolean {
  if (args.hasContact) return false;
  if (args.firstOpenAt === null) return false;
  if (args.neverAsk) return false;
  // Said from the first open: a device-only account is one lost browser away from an empty app, and
  // that is true before the first invoice as much as after it.
  if (args.dismissedAt !== null && args.now - args.dismissedAt < ASK_AGAIN_DAYS * DAY) return false;
  return true;
}

/** «ما تشوفهاش تاني»: قرار نهائي، مش تأجيل — مفيش سؤال تاني بعدها. */
const foreverKey = (userId: string) => `account-ask-never:${userId}`;

export function dismissForever(userId: string): void {
  try {
    localStorage.setItem(foreverKey(userId), "1");
  } catch {
    /* جهاز مش قادر يتذكر القرار هيسأل تاني — وده الفشل الآمن */
  }
}

export function isDismissedForever(userId: string): boolean {
  try {
    return localStorage.getItem(foreverKey(userId)) === "1";
  } catch {
    return false;
  }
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
