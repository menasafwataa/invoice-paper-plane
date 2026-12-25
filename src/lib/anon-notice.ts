/**
 * Whether the person using the app is on a device-only account.
 *
 * «ابدأ على الجهاز ده» opens an anonymous session: a real account with a real company, but with no
 * email and no password. The work is safe on the server, and the *way back to it* is the session
 * saved in this browser. Clear the browser's data, change the phone, and there is nothing to sign in
 * with — so the app says it out loud instead of letting him find out that way.
 */
export interface AccountIdentity {
  email?: string | null | undefined;
  phone?: string | null | undefined;
  is_anonymous?: boolean | undefined;
}

export function isDeviceOnlyAccount(user: AccountIdentity | null | undefined): boolean {
  if (!user) return false;
  if (user.is_anonymous === true) return true;
  const email = (user.email ?? "").trim();
  const phone = (user.phone ?? "").trim();
  return email === "" && phone === "";
}

/** One key per account: two people on the same device do not share what was already shown. */
const promptKey = (userId: string) => `anon-prompt-v1:${userId}`;
/**
 * **مرة واحدة على الجهاز، مش لكل معرّف** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: المودال بيتكرر ويقطع الشغل).
 *
 * العلامة كانت لكل `userId`، والجهاز كان بيغيّر معرّفه المحلي (قبل إصلاح المعرّف الثابت) — فكل
 * معرّف جديد يفتح المودال من أول وجديد. القاعدة اللي طلبها مينا: التحذير مطلوب، التكرار لأ.
 */
const devicePromptKey = "anon-prompt-v1:device";
const bannerKey = (userId: string) => `anon-banner-hidden-v1:${userId}`;

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    // A device that cannot read storage is treated as «already shown»: a notice that cannot be
    // remembered is a notice that would come back on every screen.
    return true;
  }
}

function writeFlag(key: string): void {
  try {
    localStorage.setItem(key, String(Date.now()));
  } catch {
    // Nothing to do: the prompt simply shows again next time on a device with no storage.
  }
}

/**
 * The fuller prompt: once ever, and only after there is real work to lose.
 *
 * A prompt on the first open asks a man who has not typed anything yet to protect nothing. It is
 * shown the first time the app has a document of his own, and after that the banner carries the
 * reminder so it is felt once, not nagged.
 */
export function shouldPromptAboutDeviceOnly(input: {
  userId: string;
  deviceOnly: boolean;
  hasDocuments: boolean;
}): boolean {
  if (!input.deviceOnly || !input.hasDocuments) return false;
  return !readFlag(devicePromptKey) && !readFlag(promptKey(input.userId));
}

export function markPromptShown(userId: string): void {
  writeFlag(promptKey(userId));
  writeFlag(devicePromptKey);
}

/** The banner stays until he hides it, or until he links an account and it stops being true. */
export function bannerHidden(userId: string): boolean {
  return readFlag(bannerKey(userId));
}

export function hideBanner(userId: string): void {
  writeFlag(bannerKey(userId));
}

export function showBannerAgain(userId: string): void {
  try {
    localStorage.removeItem(bannerKey(userId));
  } catch {
    // ignore
  }
}
