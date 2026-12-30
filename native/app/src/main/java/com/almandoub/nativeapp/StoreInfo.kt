package com.almandoub.nativeapp

import android.content.Context

/**
 * اسم المحل وتليفونه: محفوظين **بره قاعدة البيانات** (SharedPreferences) عشان ما يتمسحوش
 * لما شكل القاعدة يتغيّر، وبيتكتبوا على كل فاتورة وسند.
 */
object StoreInfo {
    private const val PREFS = "almandoub-native-prefs"
    private const val KEY_NAME = "store_name"
    private const val KEY_PHONE = "store_phone"
    private const val KEY_FIRST_OPEN = "first_open_done"

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun name(ctx: Context): String = prefs(ctx).getString(KEY_NAME, "") ?: ""

    fun phone(ctx: Context): String = prefs(ctx).getString(KEY_PHONE, "") ?: ""

    fun firstOpenDone(ctx: Context): Boolean = prefs(ctx).getBoolean(KEY_FIRST_OPEN, false)

    fun save(ctx: Context, name: String, phone: String) {
        prefs(ctx).edit()
            .putString(KEY_NAME, name)
            .putString(KEY_PHONE, phone)
            .putBoolean(KEY_FIRST_OPEN, true)
            .apply()
    }
}
