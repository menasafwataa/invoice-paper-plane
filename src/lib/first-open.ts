/**
 * **أول فتح: الاسم ورقم التليفون** (مينا، ٢٣–٢٤ ديسمبر ٢٠٢٦).
 *
 * الاتنين إلزاميين، و**على الجهاز بس**: بيتحفظوا في مخزن الجهاز مربوطين بالحساب، وما بيتبعتوش
 * لأي حاجة — لا للسيرفر ولا للعدّاد. تطبيق الورشة عملها كده، والبرنامج هنا بيمشي على نفس السلوك.
 *
 * وليه أصلاً؟ الاسم والرقم بيطلعوا على الورق (فاتورة، سند، كشف حساب) من غير ما يكتبهم كل مرة.
 *
 * الدوال هنا نقيّة: نص داخلة، قرار خارجة — عشان تتختبر من غير متصفح.
 */
export interface FirstOpenIdentity {
  name: string;
  phone: string;
  /** وقت الحفظ — للعرض وللتشخيص بس. */
  at: string;
}

const KEY = (userId: string) => `first-open-v1:${userId}`;

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** مخزن الجلسة: «بعدين» بيتسجل هنا، فبيموت مع الفتحة. */
function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}

/** الاسم: حرفين على الأقل بعد التشذيب. */
export function firstNameOk(value: string | null | undefined): boolean {
  return String(value ?? "").trim().length >= 2;
}

/**
 * الرقم المصري: ١١ رقم بيبدأوا ٠١ (٠١٠ · ٠١١ · ٠١٢ · ٠١٥)، وبيمشي كمان لو مكتوب +٢٠ أو بمسافات
 * وشرطات — اللي بيكتب رقمه بمسافات مش غلطان.
 */
export function firstPhoneOk(value: string | null | undefined): boolean {
  let digits = String(value ?? "").replace(/[\s\-()]/g, "");
  if (digits.startsWith("+20")) digits = `0${digits.slice(3)}`;
  else if (digits.startsWith("0020")) digits = `0${digits.slice(4)}`;
  else if (digits.startsWith("20") && digits.length === 12) digits = `0${digits.slice(2)}`;
  return /^01[0125]\d{8}$/.test(digits);
}

/** الرقم بالشكل اللي بيتخزن: أرقام لاتينية بس، من غير مسافات. */
export function cleanPhone(value: string | null | undefined): string {
  let digits = String(value ?? "").replace(/[^\d+]/g, "");
  if (digits.startsWith("+20")) digits = `0${digits.slice(3)}`;
  else if (digits.startsWith("0020")) digits = `0${digits.slice(4)}`;
  else if (digits.startsWith("20") && digits.length === 12) digits = `0${digits.slice(2)}`;
  return digits;
}

export function readFirstOpen(userId: string | null | undefined, ls: Storage | null = store()): FirstOpenIdentity | null {
  if (!userId) return null;
  try {
    const raw = ls?.getItem(KEY(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FirstOpenIdentity> | null;
    const name = String(parsed?.name ?? "").trim();
    const phone = String(parsed?.phone ?? "").trim();
    if (!firstNameOk(name) || !firstPhoneOk(phone)) return null;
    return { name, phone, at: String(parsed?.at ?? "") };
  } catch {
    return null;
  }
}

/** أول فتح خلص؟ (الاسم والرقم محفوظين وصالحين). */
export function firstOpenDone(userId: string | null | undefined, ls: Storage | null = store()): boolean {
  return readFirstOpen(userId, ls) !== null;
}

/**
 * يحفظ الاسم والرقم على الجهاز. بيرجّع `false` لو المدخلات ناقصة أو المخزن مش متاح — والشاشة
 * بتقولها بدل ما تقفل كأنها حفظت.
 */
export function saveFirstOpen(
  userId: string | null | undefined,
  name: string,
  phone: string,
  ls: Storage | null = store(),
  now: string = new Date().toISOString(),
): boolean {
  if (!userId || !firstNameOk(name) || !firstPhoneOk(phone)) return false;
  try {
    const value: FirstOpenIdentity = { name: String(name).trim(), phone: cleanPhone(phone), at: now };
    ls?.setItem(KEY(userId), JSON.stringify(value));
    return ls?.getItem(KEY(userId)) !== null;
  } catch {
    return false;
  }
}

/**
 * **«بعدين»** (٢٤ ديسمبر ٢٠٢٦، قرار مينا): اللوحة كانت بتظهر في نص الشغل (وهو بيفتح التقارير)
 * وبتغطي الشاشة، وخانتين وزرار واحد — مفيش مخرج. مينا طالب إن البرنامج يفتح ويشتغل على طول.
 *
 * «بعدين» بتسجّل إنه اتخطى (عشان ما تظهرش تاني في نص شغل)، والبيانات تتطلب في وقت مناسب —
 * أول نسخة احتياطية أو أول تفعيل — مش وهي بتفتح شاشة.
 */
export function skipFirstOpen(userId: string | null | undefined, ls: Storage | null = sessionStore(), now: string = new Date().toISOString()): boolean {
  if (!userId) return false;
  /**
   * **«بعدين» للجلسة دي بس** (قرار مينا، ٢٥ ديسمبر ٢٠٢٦): الشاشة ما تقفلش البرنامج، بس بترجع
   * تاني في الفتحة الجاية لحد ما البيانات تتكتب. كان التخطي بيتحفظ على الجهاز للأبد، فالشاشة
   * كانت تختفي خلاص — والبيانات ما توصلش.
   */
  try {
    ls?.setItem(KEY(userId), JSON.stringify({ skipped: true, at: now }));
    return ls?.getItem(KEY(userId)) !== null;
  } catch {
    return false;
  }
}

/** اتخطى أول فتح (وماتطلبش تاني في نص الشغل)؟ */
export function firstOpenSkipped(userId: string | null | undefined, ls: Storage | null = sessionStore()): boolean {
  if (!userId) return false;
  try {
    const raw = ls?.getItem(KEY(userId));
    if (!raw) return false;
    return (JSON.parse(raw) as { skipped?: boolean } | null)?.skipped === true;
  } catch {
    return false;
  }
}
