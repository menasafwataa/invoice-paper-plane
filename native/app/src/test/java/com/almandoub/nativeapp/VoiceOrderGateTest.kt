package com.almandoub.nativeapp

import android.content.Context
import android.view.ViewGroup
import org.junit.After
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **الأمر الصوتي ميزة مدفوعة** (قرار مينا، ١ يناير ٢٠٢٧: «قراءة الباركود والأمر الصوتي هيكونوا
 * في النسخة المدفوعة»). الاختبار بيحرس نفس حكم الباركود بالحرف:
 * - الزرار بيفضل ظاهر في النسخة المجانية، والمنع برسالة بتقول إنها محتاجة تفعيل.
 * - شاشة السماع نفسها ما بتفتحش من غير تفعيل (حماية تانية لنفس القاعدة).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class VoiceOrderGateTest {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private val testCode = "V2.201000000000.2099-12-31.VOICE"

    /** تفعيل للاختبار: نفس طريقة اختبار الباركود — حقن تحقق للكود، مش تعديل على الإنتاج. */
    private fun activate() {
        val device = StoreInfo.deviceFingerprint(ctx)
        LicenseStore.verifier = { code, d, today ->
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
    fun the_voice_button_is_visible_but_blocked_until_the_license_is_activated() {
        AndroidDb.reset(ctx)

        val invoice = Robolectric.buildActivity(NewInvoiceActivity::class.java).setup().get()
        val blocked = invoice.voiceGate()
        assertNotNull("شاشة الفاتورة: المنع برسالة مش بإخفاء الزرار", blocked)
        assertTrue("الرسالة بتقول إنها مدفوعة", blocked!!.contains("النسخة المدفوعة"))
        assertTrue("وبتقول إيه الميزة", blocked.contains("الأمر الصوتي"))

        activate()

        val paid = Robolectric.buildActivity(NewInvoiceActivity::class.java).setup().get()
        assertNull("بعد التفعيل بيمرّ", paid.voiceGate())
    }

    @Test
    fun the_voice_screen_does_not_open_when_the_license_is_not_activated() {
        AndroidDb.reset(ctx)
        val screen = Robolectric.buildActivity(VoiceOrderActivity::class.java).setup().get()
        assertNotNull(screen.gate())
        val content = screen.findViewById<ViewGroup>(android.R.id.content)
        assertTrue("مفيش شاشة اتبنت", (content?.childCount ?: 0) == 0)
    }

    /**
     * **أندرويد ١١ وتحت**: الزرار موجود، والضغط بيقول «محتاج أندرويد ١٢» — حتى لو النسخة مفعّلة.
     * السبب: من ١٢ بس التعرّف بيشتغل على الجهاز نفسه، والبرنامج مش بيبعت كلام على النت.
     */
    @Test
    @Config(sdk = [30])
    fun on_android_11_the_voice_order_asks_for_android_12_even_when_paid() {
        AndroidDb.reset(ctx)
        activate()

        val invoice = Robolectric.buildActivity(NewInvoiceActivity::class.java).setup().get()
        val blocked = invoice.voiceGate()
        assertNotNull("المنع برسالة، والزرار نفسه ظاهر", blocked)
        assertTrue("الرسالة بتقول الإصدار المطلوب", blocked!!.contains("أندرويد ١٢"))
        assertTrue("وبتقول ليه", blocked.contains("النت"))

        val screen = Robolectric.buildActivity(VoiceOrderActivity::class.java).setup().get()
        val content = screen.findViewById<ViewGroup>(android.R.id.content)
        assertTrue("الشاشة ما بتفتحش تحت ١٢ — ولا مايك بيتطلب", (content?.childCount ?: 0) == 0)
    }

    @Test
    fun the_voice_screen_opens_when_the_license_is_activated() {
        AndroidDb.reset(ctx)
        activate()
        val screen = Robolectric.buildActivity(VoiceOrderActivity::class.java).setup().get()
        assertNull(screen.gate())
        val content = screen.findViewById<ViewGroup>(android.R.id.content)
        assertTrue("الشاشة بتبني للمدفوع", (content?.childCount ?: 0) > 0)
    }
}
