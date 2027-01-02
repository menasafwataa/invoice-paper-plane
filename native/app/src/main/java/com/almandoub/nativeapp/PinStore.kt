package com.almandoub.nativeapp

import android.content.Context

/**
 * **الرقم السري بتاع البرنامج** (قرار مينا، ٢ يناير ٢٠٢٧) — التخزين بس، والقواعد في [Security].
 *
 * القاعدة اللي ما تتكسرش: **الرقم ده بيقفل الشاشة بس**. مش بيشفّر القاعدة، ومش بيمنع الاسترجاع،
 * ومفيش أي مسح بيانات وراه. عشان كده لو ضاع، الطريق لسه مفتوح: بصمة ← قفل شاشة الموبايل ←
 * كود الدعم ← نسخة احتياطية.
 *
 * الهش والملح في الـprefs (مفيش رقم صريح في أي مكان)، والمقارنة بوقت ثابت في [Security].
 */
object PinStore {

    private const val PREF = "almandoub-native-prefs"
    private const val KEY_HASH = "app_pin_hash"
    private const val KEY_SALT = "app_pin_salt"
    private const val KEY_LOCK_AFTER = "app_lock_after"
    private const val KEY_LAST_ACTIVE = "app_last_active"
    private const val KEY_DELETE_PIN_HASH = "delete_pin_hash"
    private const val KEY_DELETE_PIN_SALT = "delete_pin_salt"

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREF, Context.MODE_PRIVATE)

    /** فيه رقم سري متسجل؟ */
    fun hasPin(ctx: Context): Boolean =
        !prefs(ctx).getString(KEY_HASH, null).isNullOrBlank()

    private fun stored(ctx: Context): Security.Stored? {
        val h = prefs(ctx).getString(KEY_HASH, null) ?: return null
        val s = prefs(ctx).getString(KEY_SALT, null) ?: return null
        return Security.Stored(h, s)
    }

    /** يحفظ رقم جديد (بعد التحقق من شكله). بيرجّع `false` لو الرقم مش صالح. */
    fun setPin(ctx: Context, pin: String): Boolean {
        val s = Security.newPin(pin) ?: return false
        prefs(ctx).edit().putString(KEY_HASH, s.hash).putString(KEY_SALT, s.salt).apply()
        PinGuard.reset(ctx)
        touch(ctx)
        return true
    }

    fun verify(ctx: Context, pin: String): Boolean {
        val s = stored(ctx) ?: return false
        return Security.matches(pin, s)
    }

    /** شيل الرقم (بيوقف القفل). */
    fun clearPin(ctx: Context) {
        prefs(ctx).edit().remove(KEY_HASH).remove(KEY_SALT).apply()
        PinGuard.reset(ctx)
    }

    /** **الرقم السري للحذف** — طلب مينا: حذف فاتورة أو سند بيطلب رقم. */
    fun hasDeletePin(ctx: Context): Boolean =
        !prefs(ctx).getString(KEY_DELETE_PIN_HASH, null).isNullOrBlank()

    fun setDeletePin(ctx: Context, pin: String): Boolean {
        val s = Security.newPin(pin) ?: return false
        prefs(ctx).edit()
            .putString(KEY_DELETE_PIN_HASH, s.hash).putString(KEY_DELETE_PIN_SALT, s.salt).apply()
        return true
    }

    fun verifyDelete(ctx: Context, pin: String): Boolean {
        val h = prefs(ctx).getString(KEY_DELETE_PIN_HASH, null) ?: return false
        val s = prefs(ctx).getString(KEY_DELETE_PIN_SALT, null) ?: return false
        return Security.matches(pin, Security.Stored(h, s))
    }

    fun clearDeletePin(ctx: Context) {
        prefs(ctx).edit().remove(KEY_DELETE_PIN_HASH).remove(KEY_DELETE_PIN_SALT).apply()
    }

    /**
     * **بوابة الحذف** (٢ يناير ٢٠٢٧): لو فيه رقم حذف متسجل، الحذف بيطلبه الأول.
     * ولو مفيش رقم متسجل، [onOk] بتتنفذ على طول — الحذف ما بيقفش على حد.
     */
    fun askDeletePin(activity: android.app.Activity, onOk: () -> Unit) {
        if (!hasDeletePin(activity)) {
            onOk()
            return
        }
        val field = Tokens.field(activity).apply {
            hint = "رقم الحذف"
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or
                android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        Tokens.dialog(activity)
            .setTitle("رقم الحذف")
            .setMessage("الحذف محمي برقم. اكتبه عشان نكمّل.")
            .setView(field)
            .setPositiveButton("احذف") { _, _ ->
                if (verifyDelete(activity, field.text.toString().trim())) {
                    onOk()
                } else {
                    android.widget.Toast.makeText(
                        activity, "الرقم غلط — الحذف ما حصلش.", android.widget.Toast.LENGTH_SHORT,
                    ).show()
                }
            }
            .setNegativeButton("رجوع", null)
            .show()
    }

    // ——— القفل بعد مدة ———

    fun lockAfter(ctx: Context): Security.LockAfter {
        val name = prefs(ctx).getString(KEY_LOCK_AFTER, null) ?: return Security.LockAfter.FIVE_MINUTES
        return Security.LockAfter.entries.firstOrNull { it.name == name } ?: Security.LockAfter.FIVE_MINUTES
    }

    fun setLockAfter(ctx: Context, after: Security.LockAfter) {
        prefs(ctx).edit().putString(KEY_LOCK_AFTER, after.name).apply()
    }

    /** آخر لحظة كان البرنامج مفتوح فيها — أساس حساب «القفل بعد مدة». */
    fun touch(ctx: Context) {
        prefs(ctx).edit().putLong(KEY_LAST_ACTIVE, System.currentTimeMillis()).apply()
    }

    /** لازم نطلب الرقم دلوقتي؟ */
    fun shouldLock(ctx: Context): Boolean {
        if (!hasPin(ctx)) return false
        val last = prefs(ctx).getLong(KEY_LAST_ACTIVE, 0L)
        return Security.shouldLock(System.currentTimeMillis(), last, lockAfter(ctx))
    }
}
