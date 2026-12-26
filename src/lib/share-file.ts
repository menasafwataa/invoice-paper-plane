import { blobToBase64, isNativeApp, nativeCall } from "@/lib/native-bridge";
import { downloadFile } from "@/lib/share";

/**
 * **ملف واحد بيتبعت كمرفق** (٢٦ ديسمبر ٢٠٢٦).
 *
 * القياس على كل شاشات المشاركة (كشف حساب · سند · عرض سعر · تقرير) طلّع نفس النتيجة: زرار «واتساب»
 * بينزّل الملف، وبعدها واتساب بيتفتح **بكلام بس** — يعني الملف مش بيتبعت، والمستخدم بيدوّر عليه
 * ويبعته بإيده. `shareOrDownloadFile` في `share.ts` بتعمل كده لأنها بتسقط على التنزيل أول ما
 * `navigator.canShare({files})` يبقى مش متاح، ومفيش فيها مسار بيستخدم جسر التطبيق.
 *
 * الدالة دي مسار واحد صريح للملف:
 * ١) جوه الـAPK: `nativeCall("sharePdf")` — قايمة مشاركة أندرويد ومعاها الملف نفسه (واتساب منها).
 * ٢) متصفح بيدعم مشاركة ملفات: `navigator.share({ files })` — نفس القايمة ومعاها الملف.
 * ٣) غير كده: الملف بيتنزّل، والنتيجة "downloaded" — والشاشة بتقول للمستخدم بالنص إنه لازم يبعته
 *    بإيده. مفيش رسالة بتقول «اتبعت» وهي ما اتبعتتش.
 *
 * النتيجة دايمًا واحدة من أربعة، فالشاشة بتقول اللي حصل فعلًا: shared · downloaded · cancelled · failed.
 */
export type AttachResult = "shared" | "downloaded" | "cancelled" | "failed";

type ShareNavigator = Navigator & {
  canShare?: (data?: ShareData) => boolean;
  share?: (data: ShareData) => Promise<void>;
};

export async function shareFileToPhone(file: File): Promise<AttachResult> {
  // ١) الـAPK: الجسر بيفتح قايمة مشاركة أندرويد ومعاها الملف.
  if (isNativeApp()) {
    try {
      await nativeCall("sharePdf", {
        base64: await blobToBase64(file),
        name: file.name,
        mime: file.type || "application/pdf",
        title: file.name,
      });
      return "shared";
    } catch {
      /* نسخة APK قديمة من غير الطريقة دي: بنكمل للمتصفح */
    }
  }
  // ٢) متصفح بيشارك ملفات (كروم على أندرويد): القايمة ومعاها الملف.
  const nav = typeof navigator === "undefined" ? null : (navigator as ShareNavigator);
  if (nav?.canShare?.({ files: [file] }) && typeof nav.share === "function") {
    try {
      await nav.share({ files: [file], title: file.name });
      return "shared";
    } catch (error) {
      // إلغاء المستخدم مش فشل، ومايتحولش لتنزيل من غير علمه.
      if ((error as DOMException)?.name === "AbortError") return "cancelled";
      /* NotAllowedError وغيره: بنكمّل للتنزيل، والشاشة بتقول إنه اتحمّل */
    }
  }
  // ٣) مفيش مشاركة ملفات على الجهاز ده: الملف ينزل، والمستخدم يبعته بإيده.
  try {
    downloadFile(file);
    return "downloaded";
  } catch {
    return "failed";
  }
}
