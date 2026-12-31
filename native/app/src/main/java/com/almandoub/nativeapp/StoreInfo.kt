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

    /** الدور والنسخة المدفوعة برضه بره القاعدة، عشان ما يتمسحوش مع تغيير شكلها. */
    /** **الحذف للمالك والمدير بس** — المشرف والمندوب ما يمسحوش مستندات. */
    fun canDelete(ctx: android.content.Context): Boolean = can(ctx, "invoice_edit_delete")

    /** الدور الحالي كـ`Role` (أي قيمة غريبة = مندوب، زي الويب). */
    fun roleOf(ctx: Context): Role = Role.of(role(ctx))

    /**
     * **صلاحية واحدة بالسؤال**: الصفوف (role/user) لسه مش موجودة على الجهاز — الجهاز دلوقتي
     * مستخدم واحد — فالحكم بالافتراضي بتاع الدور، وده نفسه اللي في الويب.
     */
    fun can(ctx: Context, key: String): Boolean =
        allowedFor(PermissionRows(), Person("local", "local", roleOf(ctx)), key)

    fun role(ctx: Context): String = prefs(ctx).getString("role", "owner") ?: "owner"

    fun setRole(ctx: Context, role: String) {
        prefs(ctx).edit().putString("role", role).apply()
    }

    fun activationCode(ctx: Context): String = prefs(ctx).getString("activation_code", "") ?: ""

    fun setActivationCode(ctx: Context, code: String) {
        prefs(ctx).edit().putString("activation_code", code.trim()).apply()
    }

    fun save(ctx: Context, name: String, phone: String) {
        prefs(ctx).edit()
            .putString(KEY_NAME, name)
            .putString(KEY_PHONE, phone)
            .putBoolean(KEY_FIRST_OPEN, true)
            .apply()
    }
}
