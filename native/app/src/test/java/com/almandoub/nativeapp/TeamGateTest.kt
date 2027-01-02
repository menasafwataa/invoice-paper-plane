package com.almandoub.nativeapp

import android.content.Context
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **«الفريق والصلاحيات» ميزة مدفوعة** (قرار مينا، ١ يناير ٢٠٢٧).
 *
 * كانت مفتوحة بالكامل في النسخة الجديدة (`TeamActivity` مالهاش بوابة)، وفي البرنامج القديم
 * كانت مقفولة بـ`LockedFeature feature="multiUser"`. الاختبار بيقيس البوابة: من غير تفعيل
 * الشاشة ما بتفتحش، وبعد التفعيل بتفتح.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class TeamGateTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()
    private val testCode = "V2.201000000000.2099-12-31.TEST"

    /** نفس نقطة الحقن بتاعة باقي اختبارات البوابة: بنقيس البوابة مش التوقيع. */
    private fun activate() {
        val device = StoreInfo.deviceFingerprint(ctx)
        LicenseStore.verifier = { code, d, _ ->
            if (code == testCode && d == device) {
                License.Result.Ok(License.License(code, "2099-12-31", "201000000000", d))
            } else {
                License.Result.Bad("الكود غلط أو متعدّل.")
            }
        }
        StoreInfo.saveLicense(ctx, testCode, "2099-12-31", "201000000000", device)
    }

    @After
    fun clearVerifier() {
        LicenseStore.resetVerifier()
    }

    @Test
    fun the_team_screen_does_not_open_without_the_paid_version() {
        // **نفس عقد الشيكات**: مفيش واجهة اتبنت ولا بيانات فريق اتقريت، والبوابة بترفض
        // وبتسيب السبب يتقري قبل ما الشاشة تقفل.
        AndroidDb.reset(ctx)
        val team = Robolectric.buildActivity(TeamActivity::class.java).create().get()
        val content = team.findViewById<android.view.ViewGroup>(android.R.id.content)
        assertEquals("مفيش واجهة اتبنت — يعني مفيش بيانات فريق اتقريت", 0, content.childCount)
        var denied = false
        val allowed = PaidGate.check(team, PaidFeature.TEAM) { denied = true }
        assertFalse("البوابة بترفض", allowed)
        assertFalse("وما بتقفلش قبل ما السبب يتقري", team.isFinishing)
        assertFalse("و`onDenied` بيتنادى بعد الرسالة مش قبلها", denied)
    }

    @Test
    fun the_team_screen_opens_with_the_paid_version() {
        AndroidDb.reset(ctx)
        activate()
        val team = Robolectric.buildActivity(TeamActivity::class.java).create().get()
        assertFalse("بعد التفعيل الشاشة بتفتح", team.isFinishing)
    }
}
