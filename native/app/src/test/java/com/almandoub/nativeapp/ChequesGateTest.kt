package com.almandoub.nativeapp

import android.content.Context
import org.junit.After
import org.junit.Before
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
 * **«الشيكات» مدفوعة** (قرار مينا، ١ يناير ٢٠٢٧: «تتقفل في الجديد زي القديم»).
 *
 * في البرنامج القديم كانت مقفولة بالصلاحية (`useDenied("cheques")`) وبالدفع
 * (`featureUnlocked("cheques")`). هنا نفس الاتنين، والباب بيتقفل قبل أي قراءة من القاعدة.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ChequesGateTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()
    private val testCode = "V2.201000000000.2099-12-31.TEST"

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

    /**
     * **جهاز نضيف قبل كل تست**: تست تاني في نفس التشغيل ممكن يكون ساب دور «مندوب» أو ترخيص
     * مفعّل — الاتنين بيفتحوا/يقفلوا الشاشة من غير ما تكون هي غلط.
     */
    @Before
    fun cleanDevice() {
        TestState.freshDatabase(ctx)
        TestState.resetRole(ctx)
        TestState.resetLicense(ctx)
    }

    @Test
    fun the_cheques_screen_does_not_open_without_the_paid_version() {
        // **العقد الحقيقي** (٢ يناير ٢٠٢٧): البوابة بترفض، والشاشة **ما بتبنيش واجهة ولا بتقرا
        // القاعدة**. البوابة بقت تعرض السبب الأول وبتقفل الشاشة بعد ما الرسالة تتقفل (`onDenied`)،
        // فقياس «قفلت فورًا» كان بيقيس توقيت الرسالة مش الحماية. اللي بيفرق بين عيب شكلي وتسريب
        // ميزة مدفوعة هو: فيه شاشة اتبنت؟ فيه بيانات اتقريت؟
        val screen = Robolectric.buildActivity(ChequesActivity::class.java).create().get()
        val content = screen.findViewById<android.view.ViewGroup>(android.R.id.content)
        assertEquals("مفيش واجهة اتبنت — يعني مفيش بيانات شيكات اتقريت", 0, content.childCount)
        var denied = false
        val allowed = PaidGate.check(screen, PaidFeature.CHEQUES) { denied = true }
        assertFalse("البوابة بترفض", allowed)
        assertFalse("وما بتقفلش قبل ما السبب يتقري", screen.isFinishing)
        assertFalse("و`onDenied` بيتنادى بعد الرسالة مش قبلها", denied)
    }

    @Test
    fun the_cheques_screen_opens_on_a_paid_device_with_the_permission() {
        activate()
        val screen = Robolectric.buildActivity(ChequesActivity::class.java).create().get()
        assertFalse("مدفوع + الصلاحية = الشاشة بتفتح", screen.isFinishing)
    }
}
