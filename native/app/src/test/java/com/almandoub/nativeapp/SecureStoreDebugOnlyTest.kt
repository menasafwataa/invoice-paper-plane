package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **المفتاح البرمجي في بناء التطوير بس** (`D6`، ١ يناير ٢٠٢٧)، و**التحقق الحقيقي هو الافتراضي**
 * (`D8`).
 *
 * قبل كده كان فيه كشف بيئة (`Build.FINGERPRINT`) في كود الإنتاج: أي نسخة معدّلة تخليه `true`
 * وتشتغل بالمفتاح البرمجي. دلوقتي الربط بـ`BuildConfig.DEBUG`، ونسخة الإصدار ما بتوصلش للمسار ده.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class SecureStoreDebugOnlyTest {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun the_software_key_is_bound_to_the_debug_build_not_to_the_device() {
        assertEquals(
            "المفتاح البرمجي مربوط بـBuildConfig.DEBUG — مفيش كشف جهاز في الوقت التشغيلي",
            BuildConfig.DEBUG,
            SecureStore.softwareKeyAllowed(),
        )
    }

    @Test
    fun encryption_still_round_trips_in_a_debug_build() {
        val blob = SecureStore.encrypt(ctx, "كلام سر")
        assertTrue("التشفير بيشتغل", blob != null)
        assertEquals("كلام سر", SecureStore.decrypt(ctx, blob!!))
    }

    @Test
    fun the_default_verifier_is_the_real_signature_check() {
        // **الافتراضي هو `License.verify` الحقيقي**: كود بتوقيع مزيّف بيترفض من غير أي حقن.
        LicenseStore.resetVerifier()
        val result = LicenseStore.verifier("V2.201227525066.2099-12-31.AAAA", "ABCDE-FGHIJ", "2027-01-01")
        assertTrue("توقيع مزيّف بيترفض", result is License.Result.Bad)
    }
}
