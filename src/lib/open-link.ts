import { isNativeApp, nativeCall } from "./native-bridge";

/**
 * فتح رابط خارجي، ومعرفة إنه **ما اتفتحش**.
 *
 * `openExternal` بترمي نتيجة `window.open` في الأرض، فالمتصفح اللي بيمنع النوافذ (popup blocker) أو
 * WebView من غير متصفح كان الزرار يبان ميت: مفيش نافذة ولا رسالة (٢٧ ديسمبر ٢٠٢٦، عيب «زرار ميت» —
 * نفس عيلة #١٤). الدالة دي بترجّع `true/false` صريحة، والشاشة تقول الحقيقة وتنسخ الرابط بدل السكوت.
 *
 * `noopener` مش مستخدمة في `window.open` لأنها بتخلّي القيمة الراجعة `null` حتى لو النافذة اتفتحت،
 * وده بيمنع التمييز بين «اتفتحت» و«اتمنعت». بدالها بنصفّر `opener` بإيدينا بعد الفتح.
 */
export function openLinkSafely(url: string): boolean {
  if (!url) return false;
  if (isNativeApp()) {
    void nativeCall("openUrl", { url }).catch(() => undefined);
    // جوه الـAPK الفتح مسؤولية الجسر؛ مفيش طريقة نعرف بيها من هنا، فما بنقولّوش «فشل» غلط.
    return true;
  }
  try {
    const win = window.open(url, "_blank");
    if (!win) return false;
    try {
      win.opener = null;
    } catch {
      /* بعض المتصفحات مابتسمحش بالتعديل: الفتح نفسه نجح */
    }
    return true;
  } catch {
    return false;
  }
}
