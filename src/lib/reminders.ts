/**
 * «تذكيرات النهاردة»: العملاء اللي عليهم آجل مستحق، ومين فيهم ما اتكلمناهوش قريب.
 *
 * واتساب ما بيسمحش لتطبيق يبعت بداله، فالتذكير التلقائي معناه **إشعار** بيوصل على الموبايل، ومنه
 * بيدوس على العميل فيتفتح واتساب برسالة جاهزة. الحساب كله من الجهاز (أوفلاين).
 *
 * **ما بيكررش**: العميل اللي اتبعتله النهاردة أو امبارح ما يظهرش تاني النهاردة. التاريخ بيتسجل على
 * الجهاز — ما فيش عمود جديد على السيرفر، والميزة تنبيه بس، مفيش رقم بيتغيّر.
 */
import { cairoDay } from "./cairo-time";

/** آخر يوم اتكلمنا فيه مع كل عميل. المفتاح: معرّف العميل. */
const KEY = "reminder-last";
/** إعدادات الميزة: وقت الإشعار وإذنه. */
const PREF = "reminder-prefs";

export interface ReminderRow {
  id: string;
  name: string;
  phone: string | null;
  owed: number;
  /** أقدم مستحق بالأيام — اللي بيفرق في التذكير. `null` لما يبقى رصيد افتتاحي (مالوش تاريخ). */
  daysLate: number | null;
  /** آخر يوم اتكلمنا فيه (YYYY-MM-DD بتوقيت القاهرة)، أو null. */
  lastReminded: string | null;
}

export interface ReminderPrefs {
  /** الساعة اللي الإشعار بيوصل فيها، 0-23. الافتراضي ١٠ صباحًا. */
  hour: number;
  /** المستخدم رفض إذن الإشعارات → القايمة تفتح لوحدها أول ما البرنامج يفتح. */
  notificationDenied: boolean;
  /** آخر يوم فتحنا فيه القايمة تلقائيًا. */
  lastAutoOpen: string | null;
}

export const DEFAULT_HOUR = 10;

function readMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeMap(map: Record<string, string>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {
    // مفيش مكان نحفظ فيه: ما بنمنعش الشاشة، بس التكرار ممكن يحصل تاني.
  }
}

export function lastReminded(id: string): string | null {
  return readMap()[id] ?? null;
}

/** بيسجل إننا كلمنا العميل النهاردة. */
export function markReminded(id: string, day = cairoDay(new Date())): void {
  const map = readMap();
  map[id] = day;
  writeMap(map);
}

export function forgetReminders(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // خلاص
  }
}

/** فرق الأيام بين يومين (YYYY-MM-DD) — بالأيام القاهرية، مش بساعات الجهاز. */
export function daysBetweenDays(from: string, to: string): number {
  const a = new Date(`${from}T12:00:00+02:00`).getTime();
  const b = new Date(`${to}T12:00:00+02:00`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/**
 * يستحق التذكير النهاردة؟ اللي اتكلمناه النهاردة أو امبارح **لأ**.
 * السبب: عميل بياخد رسالة كل يوم = إزعاج، والرسالة بتفقد قيمتها.
 */
export function dueForReminder(last: string | null, today = cairoDay(new Date())): boolean {
  if (!last) return true;
  const gap = daysBetweenDays(last, today);
  return gap >= 2;
}

/** القايمة اللي بتظهر: اللي عليهم فلوس، الأقدم الأول، ومن غير اللي اتكلمناهم قريب. */
export function todayReminders(
  rows: ReadonlyArray<Omit<ReminderRow, "lastReminded"> & { lastReminded?: string | null }>,
  today = cairoDay(new Date()),
): ReminderRow[] {
  return rows
    .filter((r) => r.owed > 0)
    .map((r) => ({ ...r, lastReminded: r.lastReminded ?? lastReminded(r.id) }))
    .filter((r) => dueForReminder(r.lastReminded, today))
    .sort((a, b) => (b.daysLate ?? -1) - (a.daysLate ?? -1) || b.owed - a.owed);
}

export function readPrefs(): ReminderPrefs {
  try {
    const raw = localStorage.getItem(PREF);
    const parsed = raw ? (JSON.parse(raw) as Partial<ReminderPrefs>) : {};
    const hour = Number(parsed.hour);
    return {
      hour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_HOUR,
      notificationDenied: parsed.notificationDenied === true,
      lastAutoOpen: typeof parsed.lastAutoOpen === "string" ? parsed.lastAutoOpen : null,
    };
  } catch {
    return { hour: DEFAULT_HOUR, notificationDenied: false, lastAutoOpen: null };
  }
}

export function savePrefs(patch: Partial<ReminderPrefs>): ReminderPrefs {
  const next = { ...readPrefs(), ...patch };
  try {
    localStorage.setItem(PREF, JSON.stringify(next));
  } catch {
    // خلاص
  }
  return next;
}

/**
 * تفتح القايمة لوحدها؟ مرة واحدة في اليوم، وبس لما الإشعارات مرفوضة — لو الإشعار شغال، الإشعار
 * نفسه هو اللي بيوديه للقايمة.
 */
export function shouldAutoOpen(today = cairoDay(new Date())): boolean {
  const prefs = readPrefs();
  return prefs.notificationDenied && prefs.lastAutoOpen !== today;
}

export function markAutoOpened(today = cairoDay(new Date())): void {
  savePrefs({ lastAutoOpen: today });
}
