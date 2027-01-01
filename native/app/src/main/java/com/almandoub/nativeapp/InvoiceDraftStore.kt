package com.almandoub.nativeapp

import android.content.Context

/**
 * **مسودة الفاتورة اللي بتتكتب** (#40): الشاشة بتحفظ اللي مكتوب مع كل تغيير، فلو البرنامج اتقفل
 * أو الموبايل قفل نفسه، الشغل ما يضيعش — ولما تفتح الشاشة تاني بيسأل: تكمّل المسودة؟
 *
 * **المسودة بتسجّل نوعها** (قاعدة الويب `new-invoice.tsx:1529-1531`): مسودة شراء ما تترجعش
 * كفاتورة بيع. ومحفوظة في `SharedPreferences` لوحدها بره إعدادات البرنامج — المسودة شغل لحظي
 * مش إعداد، فما تدخلش في نسخة الإعدادات.
 */
object InvoiceDraftStore {
    private const val PREFS = "almandoub-invoice-draft"
    private const val KEY_JSON = "draft"
    private const val KEY_TYPE = "draft_type"

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun save(ctx: Context, type: String, json: String) {
        prefs(ctx).edit().putString(KEY_JSON, json).putString(KEY_TYPE, type).apply()
    }

    fun json(ctx: Context): String? = prefs(ctx).getString(KEY_JSON, null)
    fun type(ctx: Context): String? = prefs(ctx).getString(KEY_TYPE, null)

    fun clear(ctx: Context) {
        prefs(ctx).edit().remove(KEY_JSON).remove(KEY_TYPE).apply()
    }
}
