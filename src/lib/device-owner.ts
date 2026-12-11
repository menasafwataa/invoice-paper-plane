/**
 * الجهاز هو صاحب البيانات، مش الحساب.
 *
 * كل حاجة محفوظة على الجهاز (نسخة الشاشات، الطابور، نسخة السطور، نطاق الشركة) كانت متسمّية بمعرّف
 * المستخدم. ده صح طول ما الجلسة موجودة، وبيكسر أول ما الجلسة تروح: البرنامج بيفتح بحساب مجهول جديد،
 * والمعرّف الجديد مابيشوفش حاجة، فالبيانات موجودة على الجهاز ومش بتتفتح.
 *
 * الحل: الجهاز بيسجّل مين صاحب البيانات اللي عليه. لو الجهاز كان شايل شغل لحساب مجهول، والجلسة
 * اللي فتحت دلوقتي مجهولة كمان ومعملهاش أي شغل، الشغل القديم بيتنقل على المعرّف الجديد قبل أي
 * قراءة. مفيش حاجة بتطلع من الجهاز، ومفيش كتابة فوق شغل حد تاني:
 * - مش بننقل غير لما الاتنين (القديم والجديد) يكونوا مجهولين: شغل حساب فيه بريد مابيتنقلش أبدًا.
 * - مش بننقل لو المعرّف الجديد عنده أي حاجة أصلًا.
 */
/** An account with no email and no phone: a device-only account, the way the app opens by default. */
export function isDeviceOnlyAccount(user: { email?: string | null | undefined; phone?: string | null | undefined; is_anonymous?: boolean | undefined } | null | undefined): boolean {
  if (!user) return false;
  if (user.is_anonymous === true) return true;
  return (user.email ?? "").trim() === "" && (user.phone ?? "").trim() === "";
}

export interface DeviceOwner {
  userId: string;
  anonymous: boolean;
  at: number;
}

const OWNER_KEY = "device-owner-v1";

export function readDeviceOwner(): DeviceOwner | null {
  try {
    const raw = localStorage.getItem(OWNER_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<DeviceOwner>;
    if (!v || typeof v.userId !== "string" || !v.userId) return null;
    return { userId: v.userId, anonymous: v.anonymous === true, at: Number(v.at) || 0 };
  } catch {
    return null;
  }
}

export function rememberDeviceOwner(userId: string, anonymous: boolean, now = Date.now()): void {
  try {
    const current = readDeviceOwner();
    // Same owner: keep the original timestamp so it stays «since when this device has this data».
    if (current && current.userId === userId && current.anonymous === anonymous) return;
    localStorage.setItem(OWNER_KEY, JSON.stringify({ userId, anonymous, at: now }));
  } catch {
    // A device that cannot remember is a device that adopts nothing: the safe way to fail.
  }
}

/**
 * Every key this device keeps for a user carries their id as one whole segment of the key.
 *
 * Matched per segment, not by substring: an id that is a prefix of another one must never pull that
 * other account's rows along, and a device with two people on it has exactly that shape.
 */
export function keysFor(userId: string, keys: string[] = allKeys()): string[] {
  if (!userId) return [];
  return keys.filter((k) => k.split(":").includes(userId));
}

function allKeys(): string[] {
  try {
    const out: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k) out.push(k);
    }
    return out;
  } catch {
    return [];
  }
}

export function hasLocalDataFor(userId: string): boolean {
  return keysFor(userId).length > 0;
}

/**
 * Whether the device's data should be handed to the session that just opened.
 *
 * The case this exists for: he was working with no account, the browser cleared its data (or the app
 * was reinstalled), a fresh anonymous session opened, and the invoices are still sitting in the
 * device's storage under the old id. Anything less clear-cut is left alone — adopting into a session
 * that already has data, or from a signed-in account, would be writing over someone's rows.
 */
export function shouldAdoptDeviceData(input: {
  owner: DeviceOwner | null;
  currentUserId: string;
  currentAnonymous: boolean;
}): boolean {
  const { owner, currentUserId, currentAnonymous } = input;
  if (!owner) return false;
  if (!currentUserId) return false;
  if (!currentAnonymous) return false;
  if (!owner.anonymous) return false;
  if (owner.userId === currentUserId) return false;
  // The new session must be empty; otherwise there is nothing to adopt and something to overwrite.
  return !hasLocalDataFor(currentUserId);
}

/**
 * Moves every local key and every stored entry from one id to another.
 *
 * Only the id segment changes: the company scope inside the key, the payloads, and the timestamps
 * stay exactly as they were, so the copy still says when it was taken and for which company.
 */
export function adoptLocalData(fromUserId: string, toUserId: string): { keys: number } {
  if (!fromUserId || !toUserId || fromUserId === toUserId) return { keys: 0 };
  let moved = 0;
  try {
    const mine = keysFor(fromUserId);
    // Written in two passes: read everything first, so a key created by the rename is not re-read.
    const pairs = mine.map((k) => [k, k.split(fromUserId).join(toUserId)] as const);
    for (const [oldKey, newKey] of pairs) {
      if (oldKey === newKey) continue;
      const value = localStorage.getItem(oldKey);
      if (value === null) continue;
      // Never land on top of a key the new session already has.
      if (localStorage.getItem(newKey) !== null) continue;
      localStorage.setItem(newKey, value);
      localStorage.removeItem(oldKey);
      moved += 1;
    }
  } catch {
    return { keys: moved };
  }
  return { keys: moved };
}
