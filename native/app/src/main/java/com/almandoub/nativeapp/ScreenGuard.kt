package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.view.WindowManager

/**
 * **منع تصوير الشاشة** (`FLAG_SECURE`) — **اختيار في الإعدادات، مقفول افتراضيًا**.
 *
 * قرار مينا (١ يناير ٢٠٢٧): السكرين شوت **شغال عادي** من غير ما حد يشغّل حاجة، لأنه بيشتغل بيه
 * (بياخد صورة الفاتورة ويبعتها واتساب). اللي عايز يقفل التصوير بيفتح المفتاح بنفسه من
 * الإعدادات ← «منع تصوير الشاشة».
 *
 * - **الافتراضي مقفول** ([ScreenPolicy.DEFAULT_ENABLED]): مفيش `FLAG_SECURE` على أي شاشة،
 *   والفلاج **بيتشال** لو كان متحط قبل كده — يعني الإعداد الجديد بيلغي أي قفل قديم فورًا.
 * - لما المفتاح يتشغّل: الفلاج بيتحط على **كل شاشات البرنامج**، وقت الإنشاء ووقت الرجوع للشاشة.
 * - **مش مربوط بأي قفل تاني** (لا الرقم السري ولا الدور): مفتاح مستقل في الإعدادات.
 *
 * اللي بيتغطي: نوافذ الشاشات. النوافذ المنبثقة (AlertDialog) بتبقى نافذة لوحدها في أندرويد،
 * فمش متغطية بالفلاج ده.
 */
object ScreenGuard {

    private const val PREFS = "almandoub-native-prefs"
    private const val KEY_BLOCK_SCREENSHOTS = "block_screenshots"

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** المفتاح مفتوح؟ (الافتراضي: مقفول — يعني التصوير مسموح). */
    fun enabled(ctx: Context): Boolean =
        ScreenPolicy.isEnabled(prefs(ctx).getString(KEY_BLOCK_SCREENSHOTS, null))

    /** تشغيل/إطفاء المفتاح — من الإعدادات بس. */
    fun setEnabled(ctx: Context, on: Boolean) {
        prefs(ctx).edit().putString(KEY_BLOCK_SCREENSHOTS, ScreenPolicy.stored(on)).apply()
    }

    /**
     * بيتنادى من [AlmandoubApp] على كل شاشة (إنشاء + رجوع): بيحط الفلاج لو المفتاح مفتوح،
     * وبيشيله لو مقفول — عشان تغيير الإعداد يبان على طول مش بعد إعادة تشغيل.
     */
    fun secure(activity: Activity?) {
        val a = activity ?: return
        try {
            if (enabled(a)) {
                a.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            } else {
                a.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
        } catch (e: Throwable) {
            // شاشة اتقفلت في نص الطريق — مفيش داعي نوقف أي حاجة.
        }
    }
}
