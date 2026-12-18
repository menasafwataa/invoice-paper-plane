/**
 * تذكير النهاردة على الموبايل: منبّه يومي + إشعار، أو — لو مفيش إذن — القايمة تفتح لوحدها.
 *
 * في المتصفح مفيش منبّه يومي ممكن من غير سيرفر، فالمسار ده بيقفل ويشتغل بدله `shouldAutoOpen`.
 * وفي الأبلكيشن بيستخدم `RemindersPlugin` (أندرويد أصلي) — **ومحتاج تجربة على جهاز حقيقي**،
 * لأن المنبّه والإشعار مالهمش تغطية في التستات.
 */
import { isNativeApp } from "./native-bridge";
import { readPrefs, savePrefs } from "./reminders";

type Cap = { nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown> };
type NativeResult = { scheduled?: boolean; permission?: boolean; open?: boolean };

function bridge(): Cap | undefined {
  return typeof window === "undefined" ? undefined : (window as unknown as { Capacitor?: Cap }).Capacitor;
}

async function call(method: string, options: Record<string, unknown>): Promise<NativeResult> {
  const cap = bridge();
  if (!cap?.nativePromise) throw new Error("not in the app");
  return (await cap.nativePromise("Reminders", method, options)) as NativeResult;
}

/**
 * بيظبط المنبّه بالعدد الحالي. الإذن بيطلب مرة واحدة؛ لو اترفض، بنسجّلها عشان القايمة تفتح لوحدها.
 */
export async function syncDailyReminder(count: number, hour = readPrefs().hour): Promise<"scheduled" | "denied" | "web"> {
  if (!isNativeApp()) return "web";
  try {
    const res = await call("schedule", { hour, count });
    if (res.permission === false) {
      savePrefs({ notificationDenied: true });
      return "denied";
    }
    savePrefs({ notificationDenied: false });
    return "scheduled";
  } catch {
    return "web";
  }
}

/** العدد بس، كل ما الشاشة تفتح — عشان الإشعار ما يقولش رقم قديم. */
export async function pushReminderCount(count: number): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await call("setCount", { count });
  } catch {
    // الشاشة شغالة عادي؛ الإشعار بس هيقول آخر رقم معروف.
  }
}

/** البرنامج اتفتح من الإشعار؟ */
export async function consumeReminderOpen(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    return (await call("consumeOpen", {})).open === true;
  } catch {
    return false;
  }
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    return (await call("requestPermission", {})).permission === true;
  } catch {
    return false;
  }
}
