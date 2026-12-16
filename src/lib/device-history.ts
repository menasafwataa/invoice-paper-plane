import { storedUserId } from "./auth-session";
import { lastLiveAtSnapshot } from "./offline-cache";
import { cacheScope } from "./scope";

/**
 * هل الموبايل ده اشتغل قبل كده وعليه بيانات؟
 *
 * الفرق بين «أول تثبيت» و«جهاز شغّال»: في الأول مفيش حاجة تتعرض، فشاشة انتظار كاملة معناها. وفي
 * التاني كل البيانات على الجهاز، وأي شاشة انتظار بتمنع الشغل من غير سبب (Mena، 16 ديسمبر:
 * «ممنوع شاشة تحميل بتمنع الشغل»).
 *
 * العلامتين اللي بنقرا منهم: النطاق المحفوظ (شركة/فرع اشتغل عليهم الجهاز) وآخر رد من السيرفر
 * اتسجل على الجهاز. أي واحد منهم موجود = الجهاز اشتغل قبل كده.
 */
export function deviceWorkedBefore(): boolean {
  const userId = storedUserId();
  if (!userId) return false;
  return cacheScope(userId) !== "none" || lastLiveAtSnapshot() > 0;
}
