package com.almandoub.nativeapp

import android.content.Context

/**
 * **إخفاء المبالغ** (طلب مينا، ٢ يناير ٢٠٢٧): مفتاح واحد بيخلي كل رقم مالي على الشاشة نجوم،
 * لحد ما المستخدم يدوس عليه.
 *
 * **مكان واحد بس**: [Tokens.money] هي اللي بتقرا المفتاح ده. أي شاشة بتعرض فلوس بتمر منها، فمفيش
 * شاشة هتفضل سايبة أرقامها مكشوفة. و`Paper.amount`/`Paper.money` (المطبوعات والمصدَّر) **مش**
 * بيقروا المفتاح — فاتورة مطبوعة أو ملف Excel ما بيتغيّروش.
 *
 * القيمة محفوظة في الـprefs، وبتتحمّل مرة واحدة عند فتح البرنامج ([load])، فالقراءة في كل رقم
 * ما بتلمسش القرص.
 */
object Amounts {

    private const val PREF = "almandoub-native-prefs"
    private const val KEY = "hide_amounts"

    @Volatile
    var hidden: Boolean = false
        private set

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREF, Context.MODE_PRIVATE)

    /** بتتنادى مرة واحدة عند فتح البرنامج. */
    fun load(ctx: Context) {
        hidden = prefs(ctx).getBoolean(KEY, false)
    }

    fun set(ctx: Context, on: Boolean) {
        hidden = on
        prefs(ctx).edit().putBoolean(KEY, on).apply()
    }
}
