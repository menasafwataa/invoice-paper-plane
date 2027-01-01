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
 * **رجوع ساعة التليفون ما بيمدّدش ترخيص** (١ يناير ٢٠٢٧) — على مستوى المتجر:
 * اليوم اللي شفنا فيه الجهاز بيتحفظ مشفّر مع أي قراءة، والحساب بيمشي على الأحدث.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class LicenseSeenDayTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun legacyLicense(expires: String) {
        ctx.getSharedPreferences("almandoub-native-prefs", Context.MODE_PRIVATE).edit()
            .putString("activation_code", "V2.201227525066.$expires.SIG")
            .putString("license_expires", expires)
            .putString("license_phone", "201227525066")
            .putString("license_device", StoreInfo.deviceFingerprint(ctx))
            .apply()
        LicenseStore.verifier = { code, d, today ->
            if (today > expires) License.Result.Bad("الكود ده انتهت صلاحيته في $expires.")
            else License.Result.Ok(License.License(code, expires, "201227525066", d))
        }
    }

    @After
    fun clearVerifier() {
        LicenseStore.resetVerifier()
    }

    @Test
    fun the_day_we_saw_the_device_is_recorded_encrypted_on_every_read() {
        legacyLicense("2027-01-31")
        LicenseStore.status(ctx)
        assertEquals(
            "اليوم بيتحفظ مشفّر بره الترخيص",
            LicenseStore.today(ctx),
            SecureStore.get(ctx, "license_seen"),
        )
    }

    @Test
    fun a_rolled_back_clock_does_not_revive_an_expired_legacy_license() {
        // البرنامج شاف الجهاز يوم ٢٠٢٧-١٢-٣١ (بعد ما الترخيص خلص)، والمستخدم رجّع الساعة.
        SecureStore.put(ctx, "license_seen", "2027-12-31")
        legacyLicense("2027-01-31")
        val state = LicenseStore.status(ctx)
        assertTrue("الترخيص المنتهي ما بيرجعش شغال برجوع الساعة: $state", !state.paid)
    }

    @Test
    fun the_same_license_is_paid_when_no_later_day_was_seen() {
        legacyLicense("2027-01-31")
        assertTrue("قبل الانتهاء الترخيص شغال", LicenseStore.status(ctx).paid)
    }
}
