package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **الترخيص**: التوقيع بيتحقق كل مرة، البصمة بتتقارن، والساعة ما بترجعش.
 * الاختبار بيستخدم دالة تحقق مزيّفة (مش توقيع حقيقي) عشان يقيس **القرار** مش التشفير،
 * والتوقيع الحقيقي متست في `LicenseTest`.
 */
class EntitlementTest {

    private val fp = "ABCDE-FGHIJ"

    /** تحقق مزيّف: الكود «GOOD-<expires>» صحيح، وأي حاجة تانية غلط. */
    private val verify: LicenseVerify = { code, device, today ->
        if (code.startsWith("GOOD-")) {
            val exp = code.removePrefix("GOOD-")
            if (exp < today) License.Result.Bad("الكود ده انتهت صلاحيته في $exp.") else
                License.Result.Ok(License.License(code, exp, "201227525066", device))
        } else {
            License.Result.Bad("الكود غلط أو متعدّل.")
        }
    }

    private fun stored(
        code: String = "GOOD-2027-06-30",
        expires: String = "2027-06-30",
        device: String = fp,
        lastSeen: String = "2027-01-01",
        legacy: Boolean = false,
    ) = StoredLicense(code, expires, "201227525066", device, lastSeen, legacy)

    @Test
    fun a_valid_license_for_this_device_is_paid() {
        val e = Entitlements.evaluate(stored(), "2027-01-10", fp, verify)
        assertTrue(e is Entitlement.Paid)
        assertEquals("2027-06-30", (e as Entitlement.Paid).expires)
        assertEquals("١٧١ يوم فاضل", 171L, e.daysLeft)
    }

    @Test
    fun no_license_means_free() {
        assertTrue(Entitlements.evaluate(null, "2027-01-10", fp, verify) is Entitlement.Free)
        assertTrue(Entitlements.evaluate(stored(code = ""), "2027-01-10", fp, verify) is Entitlement.Free)
    }

    /** نسخ ملف التفعيل على تليفون تاني ما بيعملش نسخة مدفوعة. */
    @Test
    fun a_license_copied_to_another_device_is_free() {
        val e = Entitlements.evaluate(stored(), "2027-01-10", "ZZZZZ-YYYYY", verify)
        assertTrue(e is Entitlement.Free)
        assertTrue((e as Entitlement.Free).reason.contains("مش للجهاز"))
    }

    /** الكود المعدّل أو غير الموقّع ما بيدخلش مدفوع بالسكوت. */
    @Test
    fun a_tampered_code_is_free_even_with_a_future_expiry_string() {
        val e = Entitlements.evaluate(stored(code = "HACK-2099-01-01", expires = "2099-01-01"), "2027-01-10", fp, verify)
        assertTrue("النص مكتوب ٢٠٩٩ بس التوقيع غلط", e is Entitlement.Free)
    }

    /** ترخيص قديم (legacy) توقيعه غلط: بيقول للعميل يكتب الكود تاني، ما بيفتحش بالسكوت. */
    @Test
    fun a_legacy_license_without_a_valid_signature_is_not_paid_silently() {
        val e = Entitlements.evaluate(
            stored(code = "HACK-2099-01-01", expires = "2099-01-01", legacy = true),
            "2027-01-10", fp, verify,
        )
        assertTrue(e is Entitlement.Free)
        assertTrue((e as Entitlement.Free).reason.contains("مش موقّع"))
    }

    /** **رجوع الساعة**: آخر يوم اتشاف ٢٠٢٧-٠١-٠٥، النهاردة ٢٠٢٦-١٢-٠١، والترخيص خلص ٢٠٢٧-٠١-٠١. */
    @Test
    fun rolling_the_clock_back_does_not_revive_an_expired_license() {
        // الترخيص خلص ٢٠٢٧-٠١-٠١، وآخر يوم شفناه ٢٠٢٧-٠١-٠٥ (يعني عارفين إنه خلص).
        // المستخدم رجّع تاريخ التليفون لـ٢٠٢٦-١٢-٠١ عشان يرجّعه شغّال.
        val expired = stored(code = "GOOD-2027-01-01", expires = "2027-01-01", lastSeen = "2027-01-05")
        val e = Entitlements.evaluate(expired, "2026-12-01", fp, verify)
        assertTrue("الساعة رجعت لورا — الحساب بأحدث يوم", e is Entitlement.Free)
        assertEquals("2027-01-05", Entitlements.effectiveDay(expired, "2026-12-01"))
        // ونفس الترخيص من غير رجوع الساعة برضه منتهي
        assertTrue(Entitlements.evaluate(expired, "2027-01-06", fp, verify) is Entitlement.Free)
    }

    @Test
    fun the_last_seen_day_only_moves_forward() {
        assertEquals("2027-01-10", Entitlements.nextLastSeen(stored(lastSeen = "2027-01-01"), "2027-01-10"))
        assertEquals("2027-01-05", Entitlements.nextLastSeen(stored(lastSeen = "2027-01-05"), "2026-12-01"))
    }

    /** **الترحيل**: العميل اللي دفع قبل التحديث ما يقفلش عليه — الكود القديم الموقّع بيتحوّل. */
    @Test
    fun a_signed_legacy_license_migrates_without_asking_for_the_code() {
        val (next, reason) = Entitlements.migrate(stored(legacy = true), "2027-01-10", fp, verify)
        assertNull("مفيش سبب رفض", reason)
        assertTrue("بقى ترخيص جديد", next != null && !next!!.legacy)
        assertEquals("2027-06-30", next!!.expires)
        assertEquals("آخر يوم اتشاف اتحط", "2027-01-10", next.lastSeenDay)
        assertTrue("وبعد الترحيل مدفوع", Entitlements.evaluate(next, "2027-01-10", fp, verify) is Entitlement.Paid)
    }

    /**
     * **استرداد الملكية لمرة واحدة**: صاحب الحساب الدافع اللي دوره اتحوّل لمندوب (أو لسه مش مالك)
     * وما عملش رقم سري ⇒ يرجع مالك، بشرط ترخيص **موقّع ومدفوع**. وغير كده مفيش استرداد.
     */
    @Test
    fun ownership_recovery_needs_a_paid_license_and_happens_once() {
        val paid = Entitlements.evaluate(stored(), "2027-01-10", fp, verify)
        assertTrue("مدفوع + مفيش رقم سري + مش مالك ⇒ يرجع مالك",
            Entitlements.ownershipRecoveryDue(paid, Role.REP, pinSet = false, alreadyDone = false))
        assertTrue("مالك أصلاً ⇒ مفيش حاجة تتعمل",
            !Entitlements.ownershipRecoveryDue(paid, Role.OWNER, false, false))
        assertTrue("فيه رقم سري ⇒ مفيش استرداد",
            !Entitlements.ownershipRecoveryDue(paid, Role.REP, pinSet = true, alreadyDone = false))
        assertTrue("حصل قبل كده ⇒ مفيش تاني",
            !Entitlements.ownershipRecoveryDue(paid, Role.REP, pinSet = false, alreadyDone = true))
        val free = Entitlements.evaluate(null, "2027-01-10", fp, verify)
        assertTrue("مش مدفوع ⇒ مفيش استرداد",
            !Entitlements.ownershipRecoveryDue(free, Role.REP, pinSet = false, alreadyDone = false))
    }

    @Test
    fun a_legacy_license_for_another_device_or_without_a_signature_does_not_migrate() {
        val (other, reason1) = Entitlements.migrate(stored(device = "ZZZZZ-YYYYY", legacy = true), "2027-01-10", fp, verify)
        assertNull(other)
        assertTrue(reason1!!.contains("جهاز تاني"))
        val (bad, reason2) = Entitlements.migrate(stored(code = "HACK-2099-01-01", legacy = true), "2027-01-10", fp, verify)
        assertNull(bad)
        assertTrue(reason2 != null)
    }
}
