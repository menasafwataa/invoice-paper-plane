package com.almandoub.nativeapp

/**
 * **الترخيص**: هل الجهاز ده مدفوع النهاردة؟
 *
 * المشكلة اللي الدالة دي بتقفلها: البرنامج كان بيقرا `license_expires` (نص) ويقارنه بتاريخ
 * النهاردة — أي حد بيكتب في الملف تاريخ ٢٠٩٩ يبقى مدفوع للأبد، والكود نفسه (اللي هو موقّع
 * Ed25519) ما بيتحققش منه تاني بعد أول مرة.
 *
 * القاعدة دلوقتي:
 * - **التوقيع بيتحقق كل مرة** (`License.verify`)، مش مرة واحدة وقت الكتابة.
 * - **البصمة بتتقارن فعلًا** بالجهاز اللي الترخيص اتحفظ عليه.
 * - **الساعة ما بترجعش**: «آخر يوم اتشاف» بيتقدّم بس. رجّع تاريخ التليفون لورا ⇒ بنحسب باليوم
 *   اللي شفناه آخر مرة، فالترخيص المنتهي ما بيرجعش شغّال.
 * - **الترحيل**: الترخيص القديم (المخزّن نص) بيتحوّل للجديد من غير ما نطلب الكود من العميل —
 *   **بس لو توقيعه صح**. اللي توقيعه غلط بيتقال صريح، ما بيدخلش مدفوع بالسكوت.
 */
data class StoredLicense(
    val code: String,
    val expires: String,
    val phone: String,
    /** البصمة اللي الكود اتوقّع عليها. */
    val device: String,
    /** آخر يوم شفنا فيه الجهاز — بيمنع رجوع الساعة. */
    val lastSeenDay: String,
    /** اتخزن بالشكل القديم (نص عادي) ولسه ما اترحّلش. */
    val legacy: Boolean = false,
)

sealed class Entitlement {
    /** مدفوع لحد [expires]، و[daysLeft] يوم فاضل (٠ = النهاردة آخر يوم). */
    data class Paid(val expires: String, val device: String, val daysLeft: Long) : Entitlement()

    /** مجاني، والسبب مكتوب للمستخدم. */
    data class Free(val reason: String) : Entitlement()

    val paid: Boolean get() = this is Paid
}

/**
 * دالة التحقق من الكود: (الكود، البصمة، اليوم) ⇒ نتيجة [License.Result].
 * بتتحقن في الاختبار، وفي التطبيق هي `License.verify` نفسها.
 */
typealias LicenseVerify = (code: String, device: String, today: String) -> License.Result

object Entitlements {

    private fun dayDiff(from: String, to: String): Long = try {
        java.time.temporal.ChronoUnit.DAYS.between(java.time.LocalDate.parse(from), java.time.LocalDate.parse(to))
    } catch (e: Throwable) {
        0L
    }

    /** اليوم اللي بنحاسب بيه: الأحدث بين يوم النهاردة وآخر يوم اتشاف (الساعة ما بترجعش). */
    fun effectiveDay(stored: StoredLicense, todayIso: String): String =
        if (stored.lastSeenDay.length == 10 && todayIso < stored.lastSeenDay) stored.lastSeenDay else todayIso

    /** آخر يوم اتشاف بعد القراءة دي — بيتقدّم بس. */
    fun nextLastSeen(stored: StoredLicense, todayIso: String): String =
        if (stored.lastSeenDay.length == 10 && stored.lastSeenDay > todayIso) stored.lastSeenDay else todayIso

    fun evaluate(
        stored: StoredLicense?,
        todayIso: String,
        fingerprint: String,
        verify: LicenseVerify = { c, d, t -> License.verify(c, d, t) },
    ): Entitlement {
        if (stored == null || stored.code.isBlank()) return Entitlement.Free("النسخة مش مفعّلة.")
        // ١) الترخيص بتاع جهاز تاني؟ (نسخ ملف التفعيل ما بيعملش نسخة مدفوعة)
        if (License.fingerprintKey(stored.device) != License.fingerprintKey(fingerprint)) {
            return Entitlement.Free("الترخيص ده مش للجهاز ده — اطلب كود بالبصمة اللي على الشاشة.")
        }
        // ٢) التوقيع — كل مرة، مش وقت الكتابة بس.
        val day = effectiveDay(stored, todayIso)
        when (val r = verify(stored.code, stored.device, day)) {
            is License.Result.Ok -> {
                val left = dayDiff(day, r.license.expires)
                return Entitlement.Paid(r.license.expires, r.license.device, if (left < 0) 0 else left)
            }
            is License.Result.Bad -> {
                return Entitlement.Free(
                    if (stored.legacy) {
                        "الترخيص المحفوظ مش موقّع — اكتب الكود اللي وصلك تاني من الإعدادات."
                    } else {
                        r.reason
                    },
                )
            }
        }
    }

    /**
     * **استرداد الملكية لمرة واحدة عند الترحيل** (قرار مينا):
     * جهاز عليه **ترخيص موقّع سليم** ومفيش رقم سري لسه ودوره مش مالك ⇒ الدور يبقى مالك.
     *
     * ليه ده مش باب خلفي: الترخيص الموقّع إحنا اللي بنصدره، واحد لكل جهاز — فاللي ماسك ترخيص
     * سليم هو صاحب الحساب. والشرط بيقع بعد أول رقم سري ([pinSet]) أو أول مرة ([alreadyDone])،
     * ومحتاج ترخيص مدفوع فعلاً — مش أي حالة.
     */
    fun ownershipRecoveryDue(
        entitlement: Entitlement?,
        role: Role,
        pinSet: Boolean,
        alreadyDone: Boolean,
    ): Boolean = !alreadyDone && !pinSet && role != Role.OWNER && entitlement is Entitlement.Paid

    /**
     * **ترحيل الشكل القديم للجديد** من غير ما نطلب الكود من العميل اللي دفع:
     * لو الكود القديم توقيعه صح ⇒ يتحول لترخيص جديد (ومش legacy).
     * لو مش موقّع ⇒ `null` وسبب واضح.
     */
    fun migrate(
        legacy: StoredLicense,
        todayIso: String,
        fingerprint: String,
        verify: LicenseVerify = { c, d, t -> License.verify(c, d, t) },
    ): Pair<StoredLicense?, String?> {
        if (legacy.code.isBlank()) return null to "مفيش كود محفوظ."
        if (License.fingerprintKey(legacy.device) != License.fingerprintKey(fingerprint)) {
            return null to "الكود المحفوظ معمول لجهاز تاني."
        }
        return when (val r = verify(legacy.code, legacy.device, todayIso)) {
            is License.Result.Ok -> StoredLicense(
                code = legacy.code,
                expires = r.license.expires,
                phone = r.license.phone,
                device = legacy.device,
                lastSeenDay = todayIso,
                legacy = false,
            ) to null
            is License.Result.Bad -> null to r.reason
        }
    }
}
