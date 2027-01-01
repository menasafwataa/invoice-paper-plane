package com.almandoub.nativeapp

import android.content.Context

/**
 * **عدّاد محاولات الرقم السري**.
 *
 * الرقم السري بتاع صاحب الحساب (٤–٦ أرقام) بيتخزن مُهشَّر بـPBKDF2 — لكن التهشير لوحده مش
 * بيمنع حد ماسك التليفون إنه يجرّب ١٠ آلاف رقم في ربع ساعة ويبقى «مالك»، ويشوف الأرباح ويغيّر
 * أي حاجة.
 *
 * القاعدة هنا: أول [FREE_TRIES] محاولات غلط بدون تأخير (عشان الرقم الغلط بالغلط ما يزعّلش حد)،
 * وبعدها **قفل تصاعدي** (٣٠ ثانية ← دقيقة ← ٢ ← ٤ … لحد ١٥ دقيقة)، والعدّاد بيرجع صفر بعد
 * محاولة ناجحة أو بعد ما القفل يخلص.
 *
 * العدّاد في الـprefs، ومقفول على «الوقت اللي فات» مش على التاريخ، فتقديم ساعة التليفون مش
 * بيفك القفل.
 */
object PinGuard {

    private const val PREF_FAILS = "pin_guard_fails"
    private const val PREF_LOCK_UNTIL = "pin_guard_lock_until"

    /** عدد المحاولات الغلط المسموحة قبل أول تأخير. */
    const val FREE_TRIES = 5

    /** أطول تأخير — ١٥ دقيقة. */
    const val MAX_DELAY_MS = 15L * 60 * 1000

    /** تأخير أول قفل — ٣٠ ثانية. */
    const val FIRST_DELAY_MS = 30L * 1000

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences("almandoub-native-prefs", Context.MODE_PRIVATE)

    /** المفاتيح بتتقسم بـ[ns] عشان حارس كود العضو ما يقفلش رقم صاحب الحساب والعكس. */
    private fun failsKey(ns: String) = "${ns}$PREF_FAILS"
    private fun lockKey(ns: String) = "${ns}$PREF_LOCK_UNTIL"

    fun fails(ctx: Context, ns: String = ""): Int = prefs(ctx).getInt(failsKey(ns), 0)

    /** كام مللي باقيين في القفل؟ صفر = مفتوح. */
    fun lockedForMs(ctx: Context, ns: String = ""): Long {
        val until = prefs(ctx).getLong(lockKey(ns), 0L)
        val left = until - System.currentTimeMillis()
        return if (left > 0) left else 0L
    }

    fun isLocked(ctx: Context, ns: String = ""): Boolean = lockedForMs(ctx, ns) > 0

    /** رسالة الانتظار للمستخدم، أو `null` لو مفيش قفل. */
    fun message(ctx: Context, ns: String = ""): String? {
        val left = lockedForMs(ctx, ns)
        if (left <= 0) return null
        val secs = (left + 999) / 1000
        val shown = if (secs >= 60) "${(secs + 59) / 60} دقيقة" else "$secs ثانية"
        return "الرقم السري اتغلط $FREE_TRIES مرات — استنى $shown وجرّب تاني."
    }

    /** تسجيل محاولة: صح يبقى تصفير، غلط يبقى عدّاد وقفل تصاعدي. بيرجّع مدة القفل الجديدة. */
    fun noteAttempt(ctx: Context, ok: Boolean, ns: String = ""): Long {
        val p = prefs(ctx)
        if (ok) {
            p.edit().putInt(failsKey(ns), 0).putLong(lockKey(ns), 0L).apply()
            return 0L
        }
        val fails = p.getInt(failsKey(ns), 0) + 1
        var until = p.getLong(lockKey(ns), 0L)
        if (fails >= FREE_TRIES) {
            val over = fails - FREE_TRIES
            var delay = FIRST_DELAY_MS
            repeat(over.coerceAtMost(10)) { delay = (delay * 2).coerceAtMost(MAX_DELAY_MS) }
            until = System.currentTimeMillis() + delay
        }
        p.edit().putInt(failsKey(ns), fails).putLong(lockKey(ns), until).apply()
        return (until - System.currentTimeMillis()).coerceAtLeast(0L)
    }

    /** تصفير كامل — لما صاحب الحساب يعمل رقم سري جديد. */
    fun reset(ctx: Context, ns: String = "") {
        prefs(ctx).edit().putInt(failsKey(ns), 0).putLong(lockKey(ns), 0L).apply()
    }
}
