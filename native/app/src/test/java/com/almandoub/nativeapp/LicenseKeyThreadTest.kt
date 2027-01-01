package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **الـKeystore بتاع الترخيص بره الـmain thread** (١ يناير ٢٠٢٧).
 *
 * فك تشفير الترخيص بيحصل وقت فتح البرنامج ومع كل دوسة على ميزة مدفوعة. لو حصل على الخيط
 * الرئيسي، أول فتحة على تليفون ضعيف بتعلّق — ومينا معياره ثانية واحدة لكل حركة.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class LicenseKeyThreadTest {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun the_license_is_read_on_a_background_thread() {
        LicenseStore.lastKeyThread = null
        // الخيط اللي بنكتب منه هنا هو الـmain في Robolectric
        LicenseStore.load(ctx)
        assertEquals(
            "قراءة الترخيص لازم تكون على خيط المفتاح",
            "almandoub-license-key",
            LicenseStore.lastKeyThread,
        )
    }

    @Test
    fun saving_the_license_is_off_the_main_thread_too() {
        LicenseStore.lastKeyThread = null
        LicenseStore.save(
            ctx,
            StoredLicense(
                code = "code",
                expires = "2099-01-01",
                phone = "+201000000000",
                device = StoreInfo.deviceFingerprint(ctx),
                lastSeenDay = LicenseStore.today(ctx),
                legacy = false,
            ),
        )
        assertEquals("almandoub-license-key", LicenseStore.lastKeyThread)
    }
}
