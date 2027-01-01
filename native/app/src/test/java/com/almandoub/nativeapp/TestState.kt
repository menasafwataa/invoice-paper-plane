package com.almandoub.nativeapp

import android.content.Context

/**
 * **عزل حالة بين التستات** (١ يناير ٢٠٢٧).
 *
 * الشاشات بتقرا الدور والترخيص من `SecureStore` + كاش ستاتيك في `StoreInfo`، والقاعدة من
 * مفرد `AndroidDb`. Robolectric بيشغّل التستات كلها في نفس الـJVM على نفس الـprefs ونفس
 * ملف القاعدة — فتست بيغيّر الدور لمندوب بيسيب اللي بعده بيقرا «مندوب»، وتست بيسيب قاعدة
 * v3 بيمنع اللي بعده يفتح v2 («Can't downgrade database from version 3 to 2»).
 *
 * الدوال دي بترجّع الجهاز لحالته الافتراضية (مالك · مش مدفوع · قاعدة جديدة) قبل كل تست
 * محتاج كده. مفيش أي قرار منتج هنا — دي حالة تست بس.
 */
object TestState {

    private const val PREFS = "almandoub-native-prefs"
    private const val DB_NAME = "almandoub-native.db"

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** **الدور مالك من جديد**: بيمسح المشفّر والقديم، وبيفضّي كاش `StoreInfo`. */
    fun resetRole(ctx: Context) {
        SecureStore.remove(ctx, "role")
        prefs(ctx).edit().remove("role").remove("enc_role").commit()
        StoreInfo.invalidateRole()
    }

    /** **الجهاز مش مدفوع من جديد**: الترخيص والكاش اللي اتحسب منه. */
    fun resetLicense(ctx: Context) {
        for (key in listOf(
            "license_v2",
            "activation_code",
            "license_expires",
            "license_phone",
            "license_device",
            "license_seen",
        )) {
            SecureStore.remove(ctx, key)
            prefs(ctx).edit().remove(key).commit()
        }
        LicenseStore.invalidate()
        LicenseStore.resetVerifier()
    }

    /** **قاعدة فاضية من جديد**: بنقفل المقبض الحالي وبنمسح الملف وملحقاته. */
    fun freshDatabase(ctx: Context) {
        AndroidDb.reset(ctx)
        val file = ctx.applicationContext.getDatabasePath(DB_NAME)
        for (suffix in listOf("", "-wal", "-shm", "-journal")) {
            try {
                java.io.File(file.path + suffix).delete()
            } catch (ignored: Throwable) {
            }
        }
    }
}
