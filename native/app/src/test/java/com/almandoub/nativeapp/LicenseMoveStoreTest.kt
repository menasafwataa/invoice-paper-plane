package com.almandoub.nativeapp

import android.content.Context
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **نقل التفعيل من البرنامج القديم** (قرار مينا، ١ يناير ٢٠٢٧) — على مستوى المتجر مش الشاشة:
 * الترخيص بيتكتب مربوط بجهاز النهاردة، والتوقيع بيفضل على البصمة القديمة، والبرنامج يبقى مدفوع.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class LicenseMoveStoreTest {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private val oldFp = "WN5M7-PZR5A"
    private val testCode = "V2.201227525066.2027-12-31.TEST"

    /** تحقق مزيّف: بيقبل الكود ده على البصمة القديمة بس (نفس نقطة الحقن بتاعة باقي الاختبارات). */
    private fun acceptOldFingerprintOnly() {
        LicenseStore.verifier = { code, device, _ ->
            if (code == testCode && License.fingerprintKey(device) == License.fingerprintKey(oldFp)) {
                License.Result.Ok(License.License(code, "2027-12-31", "201227525066", device))
            } else {
                License.Result.Bad("الكود غلط أو متعدّل.")
            }
        }
    }

    @After
    fun resetVerifier() {
        LicenseStore.resetVerifier()
    }

    @Test
    fun moving_writes_a_license_bound_to_this_device_and_the_app_is_paid() {
        acceptOldFingerprintOnly()
        LicenseStore.lastKeyThread = null

        val outcome = LicenseStore.move(ctx, testCode, oldFp)
        assertTrue("النقل لازم ينجح: $outcome", outcome is LicenseStore.MoveOutcome.Ok)

        val stored = LicenseStore.load(ctx)!!
        assertEquals("الترخيص بيتحفظ على جهاز النهاردة", StoreInfo.deviceFingerprint(ctx), stored.device)
        assertEquals(
            "والتوقيع بيفضل على البصمة القديمة",
            License.fingerprintKey(oldFp),
            License.fingerprintKey(stored.movedFrom),
        )

        val state = LicenseStore.status(ctx)
        assertTrue("بعد النقل البرنامج يبقى مدفوع: $state", state.paid)
        // القراءة بتحفظ آخر يوم، ولازم ما تضيّعش أصل النقل.
        assertEquals(License.fingerprintKey(oldFp), License.fingerprintKey(LicenseStore.load(ctx)!!.movedFrom))
        assertEquals("الشغل كله على خيط المفتاح", "almandoub-license-key", LicenseStore.lastKeyThread)
    }

    @Test
    fun the_same_code_does_not_move_twice_on_the_same_device() {
        acceptOldFingerprintOnly()
        LicenseStore.move(ctx, testCode, oldFp)
        val again = LicenseStore.move(ctx, testCode, oldFp)
        assertTrue(again is LicenseStore.MoveOutcome.Bad)
        assertTrue(
            "لازم يقول إنه متنقل بالفعل: $again",
            (again as LicenseStore.MoveOutcome.Bad).reason.contains("بالفعل"),
        )
    }

    @Test
    fun a_fingerprint_that_is_this_device_is_not_a_move() {
        acceptOldFingerprintOnly()
        val outcome = LicenseStore.move(ctx, testCode, StoreInfo.deviceFingerprint(ctx))
        assertTrue(outcome is LicenseStore.MoveOutcome.Bad)
    }

    @Test
    fun a_rejected_code_leaves_the_device_on_the_free_version() {
        LicenseStore.verifier = { _, _, _ -> License.Result.Bad("الكود غلط أو متعدّل.") }
        val outcome = LicenseStore.move(ctx, testCode, oldFp)
        assertTrue(outcome is LicenseStore.MoveOutcome.Bad)
        assertTrue("مفيش ترخيص بيتكتب بكود مرفوض", !LicenseStore.status(ctx).paid)
        assertEquals(null, LicenseStore.load(ctx))
    }
}
