package com.almandoub.nativeapp

import android.content.Context
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **استرداد الملكية بيحدّث نطاق القاعدة المفتوحة** (عيب ٥٤، المسار التالت).
 *
 * `changeRole` و`adoptMember` كانوا بيتصلحوا، لكن `applyOwnershipRecovery` بيكتب دور=مالك
 * من غير `syncRepScope` — فجهاز اترقّى لمالك بيفضل بيفلتر بمندوب لحد ما التطبيق يتقفل.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class OwnershipRecoveryScopeTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @After
    fun clearVerifier() = LicenseStore.resetVerifier()

    /** ترخيص مدفوع ساري على الجهاز ده. */
    private fun paidLicense() {
        ctx.getSharedPreferences("almandoub-native-prefs", Context.MODE_PRIVATE).edit()
            .putString("activation_code", "V2.201227525066.2027-12-31.SIG")
            .putString("license_expires", "2027-12-31")
            .putString("license_phone", "201227525066")
            .putString("license_device", StoreInfo.deviceFingerprint(ctx))
            .apply()
        LicenseStore.verifier = { code, d, _ ->
            License.Result.Ok(License.License(code, "2027-12-31", "201227525066", d))
        }
    }

    @Test
    fun ownership_recovery_updates_the_open_database_scope_too() {
        val db = AndroidDb.get(ctx)
        // وضع فريق (مش مستخدم واحد) عشان النطاق يبقى معتمد على الدور فعلًا:
        // **الفلتر بيشتغل بمجرد ما الجهاز يتربط بعضو مش المالك** (٢ يناير ٢٠٢٧).
        val (id, error) = db.addMember(Role.OWNER, "مندوب", "01000000007", Role.REP.key)
        assertNull(error)
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        assertNull(StoreInfo.adoptMember(ctx, id!!, Role.REP.key, ownerPin = "123456"))
        // قبل: القاعدة المفتوحة بتفلتر (مندوب)
        assertTrue("المندوب بيفلتر على شغله", db.repScope.filtering)

        paidLicense()
        StoreInfo.applyOwnershipRecovery(ctx)

        assertEquals(Role.OWNER.key, StoreInfo.role(ctx))
        // **بعد**: القاعدة المفتوحة نفسها بقت مالك — من غير إعادة تشغيل
        assertFalse("القاعدة المفتوحة لازم تتحدّث كمان", db.repScope.filtering)
    }
}
