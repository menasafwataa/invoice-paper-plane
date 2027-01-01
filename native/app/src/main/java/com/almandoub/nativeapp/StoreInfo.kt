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

    /**
     * **رمز العملة**: جدول `settings` في القاعدة هو المصدر، ودي نسخة على الجهاز عشان
     * الاستيراد والاستعادة بيبدّلوا ملف القاعدة كله — من غيرها الإعداد بيرجع للافتراضي.
     */
    fun currency(ctx: Context): String = prefs(ctx).getString("currency_symbol", "") ?: ""

    fun setCurrency(ctx: Context, symbol: String) {
        prefs(ctx).edit().putString("currency_symbol", symbol.trim()).apply()
    }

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

    /**
     * **وضع الشركة ذات المستخدم الواحد** — نفس `isLocalOnly()` في الويب: مفيش فريق، فمفيش
     * «شغل حد تاني» يتخبى. بيتحفظ على الجهاز، والافتراضي `true` لحد ما يبقى فيه أعضاء.
     */
    fun isLocalOnly(ctx: Context): Boolean = prefs(ctx).getBoolean("local_only", true)

    fun setLocalOnly(ctx: Context, on: Boolean) {
        prefs(ctx).edit().putBoolean("local_only", on).apply()
    }

    /** نطاق المستندات للدور الحالي — بيقفل الفلتر في وضع المستخدم الواحد زي الويب بالحرف. */
    fun repScope(ctx: Context): RepScope =
        currentRepScope(roleOf(ctx), "local", isLocalOnly(ctx))

    fun role(ctx: Context): String = prefs(ctx).getString("role", "owner") ?: "owner"

    /**
     * **تغيير دور الجهاز — البوابة الوحيدة**.
     *
     * الدور بيفتح الأرباح والأرصدة والإدارة، فمش بيتغيّر بدوسة: [RoleSwitch] هي اللي بتقرر
     * (صاحب الحساب بس + رقم سري صح)، والدور ما بيتكتبش غير لما القرار يسمح.
     * بترجّع سبب الرفض، أو `null` لو اتغيّر.
     */
    fun changeRole(ctx: Context, next: Role, pin: String): String? {
        val actor = roleOf(ctx)
        val pinSet = hasRolePin(ctx)
        val pinOk = pinSet && checkRolePin(ctx, pin)
        val decision = RoleSwitch.change(actor, next, pinSet, pinOk)
        if (decision.denied) return decision.reason
        prefs(ctx).edit().putString("role", next.key).apply()
        return null
    }

    // ——— الرقم السري لصاحب الحساب: مُهشَّر بملح، ما بيتخزنش نص ———

    fun hasRolePin(ctx: Context): Boolean = !prefs(ctx).getString("role_pin_hash", "").isNullOrBlank()

    /** يحفظ رقم سري جديد. بترجّع سبب الرفض لو الرقم ضعيف. */
    fun setRolePin(ctx: Context, pin: String): String? {
        RoleSwitch.pinProblem(pin)?.let { return it }
        val salt = RoleSwitch.newSalt()
        prefs(ctx).edit()
            .putString("role_pin_salt", salt)
            .putString("role_pin_hash", RoleSwitch.hash(pin, salt))
            .apply()
        return null
    }

    fun checkRolePin(ctx: Context, pin: String): Boolean {
        val p = prefs(ctx)
        val salt = p.getString("role_pin_salt", "") ?: ""
        val hash = p.getString("role_pin_hash", "") ?: ""
        if (salt.isBlank() || hash.isBlank()) return false
        return RoleSwitch.matches(pin, salt, hash)
    }

    fun activationCode(ctx: Context): String = prefs(ctx).getString("activation_code", "") ?: ""

    fun licenseExpires(ctx: Context): String = prefs(ctx).getString("license_expires", "") ?: ""

    /** **بصمة الجهاز** بنفس طريقة الويب: SHA-256 لرقم أندرويد، أول ١٠ حروف base32. */
    fun deviceFingerprint(ctx: Context): String {
        val raw = try {
            "android:" + android.provider.Settings.Secure.getString(ctx.contentResolver, android.provider.Settings.Secure.ANDROID_ID)
        } catch (e: Throwable) {
            "android:unknown"
        }
        return License.fingerprintOf(raw)
    }

    /**
     * **التفعيل بيتحفظ بالبصمة اللي اتوقّع عليها الكود**، والتحقق بعد كده بيستخدمها هي مش بصمة
     * النهاردة — عشان تحديث البرنامج ما يقفلش عميل دافع.
     */
    fun saveLicense(ctx: Context, code: String, expires: String, phone: String, device: String) {
        prefs(ctx).edit()
            .putString("activation_code", code)
            .putString("license_expires", expires)
            .putString("license_phone", phone)
            .putString("license_device", device)
            .apply()
    }

    fun licenseDevice(ctx: Context): String = prefs(ctx).getString("license_device", "") ?: ""

    fun isPaid(ctx: Context): Boolean {
        val expires = licenseExpires(ctx)
        if (expires.isEmpty()) return false
        return expires >= cairoDay(java.time.Instant.now().toString())
    }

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
