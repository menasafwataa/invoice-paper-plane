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
 * - **الساعة ما بترجعش**: «آخر يوم اتشاف» بيتقدّم بس. رجّع تاريخ التليفون لورا يبقى بنحسب باليوم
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
    /**
     * **البصمة اللي الكود موقّع عليها فعلًا، لو الترخيص اتنقل** (١ يناير ٢٠٢٧).
     *
     * الترخيص اللي بيتنقل من البرنامج القديم بيتحفظ مربوط بجهاز النهاردة ([device])، والتوقيع
     * بيفضل على البصمة القديمة ([movedFrom]) — لأن الكود اتوقّع عليها ومفيش مفتاح خاص عندنا
     * نعمل بيه كود جديد. التحقق بيفضل Ed25519 كل قراءة، بس على البصمة القديمة.
     */
    val movedFrom: String = "",
)

sealed class Entitlement {
    /** مدفوع لحد [expires]، و[daysLeft] يوم فاضل (٠ = النهاردة آخر يوم). */
    data class Paid(val expires: String, val device: String, val daysLeft: Long) : Entitlement()

    /** مجاني، والسبب مكتوب للمستخدم. */
    data class Free(val reason: String) : Entitlement()

    val paid: Boolean get() = this is Paid
}

/**
 * دالة التحقق من الكود: (الكود، البصمة، اليوم) يبقى نتيجة [License.Result].
 * بتتحقن في الاختبار، وفي التطبيق هي `License.verify` نفسها.
 */
typealias LicenseVerify = (code: String, device: String, today: String) -> License.Result

object Entitlements {

    private fun dayDiff(from: String, to: String): Long = try {
        java.time.temporal.ChronoUnit.DAYS.between(java.time.LocalDate.parse(from), java.time.LocalDate.parse(to))
    } catch (e: Throwable) {
        0L
    }

    /**
     * **اليوم اللي بنحاسب بيه** (١ يناير ٢٠٢٧): الأحدث بين ساعة التليفون وآخر يوم شفناه الجهاز.
     *
     * `stored.lastSeenDay` بيسدّ رجوع الساعة للترخيص الموقّع، بس **الترخيص القديم** (المخزّن نص
     * عادي قبل التشفير) مالوش `lastSeenDay` أصلًا — فكان رجوع الساعة بيمدّده. عشان كده البرنامج
     * بيحفظ اليوم في مكان تاني (`license_seen`، مشفّر) وبيمرره هنا، فالحساب واحد في الحالتين.
     */
    fun billableDay(todayIso: String, seenDay: String): String =
        if (seenDay.length == 10 && todayIso < seenDay) seenDay else todayIso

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
        // ٢) التوقيع — كل مرة، مش وقت الكتابة بس. والترخيص المتنقل بيتحقق على البصمة اللي
        // الكود اتوقّع عليها (القديمة)، مش على بصمة الجهاز الجديد اللي الترخيص اتنقل عليه.
        val day = effectiveDay(stored, todayIso)
        val signedFor = if (stored.movedFrom.isNotBlank()) stored.movedFrom else stored.device
        when (val r = verify(stored.code, signedFor, day)) {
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
     * جهاز عليه **ترخيص موقّع سليم** ومفيش رقم سري لسه ودوره مش مالك يبقى الدور يبقى مالك.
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
     * **نقل ترخيص قديم على الجهاز الجديد** (قرار مينا، ١ يناير ٢٠٢٧).
     *
     * بياخد نتيجة تحقق **ناجحة** (توقيع Ed25519 صح، والكود لسه ما خلصش) وبيرجّع الترخيص اللي
     * بيتحفظ: مربوط بجهاز النهاردة، والتوقيع على البصمة القديمة اللي الكود اتعمل عليها.
     *
     * ليه محتاج البصمة القديمة: الكود نفسه `V2.<موبايل>.<تاريخ>.<توقيع>` ومفيهوش البصمة —
     * التوقيع على `almandoub-license-v2|phone|expires|fingerprint`، فمن غير البصمة القديمة
     * مفيش طريقة نبني الرسالة الموقّعة أصلًا. العميل بيجيبها من إعدادات البرنامج القديم
     * (نفس الشاشة اللي فيها الكود).
     *
     * **الحدود بصراحة**: من غير سيرفر، «الكود اتستخدم» بيتعلّم على الجهاز اللي اتنقل عليه بس.
     * يعني الكود الواحد ممكن يتنقل على أكتر من جهاز لحد ما الفترة تقفل ([License.MOVE_UNTIL]).
     */
    fun transfer(
        verified: License.License,
        currentDevice: String,
        todayIso: String,
        existing: StoredLicense? = null,
    ): Pair<StoredLicense?, String?> {
        if (!License.moveOpen(todayIso)) {
            return null to "فترة نقل التفعيل من النسخة القديمة خلصت في " +
                Paper.ltr(License.MOVE_UNTIL) + ". محتاج كود جديد للجهاز ده."
        }
        if (verified.code.isBlank()) return null to "اكتب الكود الأول."
        if (existing != null && existing.code == verified.code) {
            return null to "الكود ده متنقل على الجهاز ده بالفعل."
        }
        return StoredLicense(
            code = verified.code,
            expires = verified.expires,
            phone = verified.phone,
            device = currentDevice,
            lastSeenDay = todayIso,
            legacy = false,
            movedFrom = verified.device,
        ) to null
    }

    /**
     * **ترحيل الشكل القديم للجديد** من غير ما نطلب الكود من العميل اللي دفع:
     * لو الكود القديم توقيعه صح يبقى يتحول لترخيص جديد (ومش legacy).
     * لو مش موقّع يبقى `null` وسبب واضح.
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
