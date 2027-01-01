package com.almandoub.nativeapp

import android.app.Activity
import android.view.WindowManager

/**
 * **منع تصوير الشاشات الحسّاسة** (`FLAG_SECURE`).
 *
 * الفلاج بيمنع السكرين شوت ومعاينة الشاشة في «الشاشات الأخيرة». **مش على كل الشاشات**: مينا
 * بيشتغل بالسكرين شوت (بيبعت صورة من البرنامج كل ما يلاقي عيب)، فقفل كل حاجة بيقفل أهم طريقة
 * بيشتغل بيها. (قراره، ١ يناير ٢٠٢٧.)
 *
 * المقفول **٤ حاجات في ٣ شاشات**:
 * - الرقم السري لصاحب الحساب + أكواد الأعضاء → [TeamActivity]
 * - التفعيل/الترخيص (كود التفعيل) → [SettingsActivity]
 * - كلمة سر النسخة الاحتياطية → [BackupActivity]
 *
 * الباقي مفتوح: الرئيسية · الفواتير · الكشف · التقارير — عشان يقدر يبعت صور منها.
 */
object ScreenGuard {

    /** أسماء الشاشات المقفولة (بالاسم الكامل عشان ما يبقاش فيه اعتماد دائري). */
    private val SECURE_SCREENS = setOf(
        "com.almandoub.nativeapp.TeamActivity",
        "com.almandoub.nativeapp.SettingsActivity",
        "com.almandoub.nativeapp.BackupActivity",
    )

    fun secure(activity: Activity?) {
        val a = activity ?: return
        if (a.javaClass.name !in SECURE_SCREENS) return
        try {
            a.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        } catch (e: Throwable) {
            // شاشة اتقفلت في نص الطريق — مفيش داعي نوقف أي حاجة.
        }
    }
}
