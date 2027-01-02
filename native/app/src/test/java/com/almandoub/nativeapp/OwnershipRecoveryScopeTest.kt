package com.almandoub.nativeapp

import android.content.Context
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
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
 *
 * **إعداد التست** (٢ يناير ٢٠٢٧): الجهاز بيتحط مندوب **مباشرة** (`SecureStore` + التفضيل +
 * `setDeviceMemberId` + تصفير الكاش) — **من غير `adoptMember` ولا رقم سري**، لأن بوابة الربط
 * نفسها مش اللي بيتقاس هنا، والاسترداد مش بيشتغل أصلًا على جهاز عليه رقم سري
 * (`!pinSet` في [Entitlements.ownershipRecoveryDue]): جهاز عليه رقم سري معناها صاحب الحساب
 * موجود وقادر يغيّر الدور بنفسه.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class OwnershipRecoveryScopeTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun prefs() = ctx.getSharedPreferences("almandoub-native-prefs", Context.MODE_PRIVATE)

    @After
    fun clearVerifier() = LicenseStore.resetVerifier()

    /**
     * **حالة نضيفة في كل تست**: يوم استرداد قديم، رقم سري، أو كاش دور محسوب من تست سابق في نفس
     * الـJVM — أي واحد فيهم بيخلّي `applyOwnershipRecovery` ترجع من غير ما تكتب حاجة، والفشل
     * بيبان كأن الكود غلط.
     */
    @Before
    fun cleanSlate() {
        LicenseStore.resetVerifier()
        prefs().edit()
            .remove("owner_recovery_at")
            .remove("role_pin_hash")
            .remove("role_pin_salt")
            .apply()
        TestState.resetRole(ctx)
    }

    /** ترخيص مدفوع ساري على الجهاز ده — بنفس طريقة باقي التستات (تحقق محقون + تفضيلات الترخيص). */
    private fun paidLicense() {
        prefs().edit()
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
        // **الجهاز مندوب مباشرة** — نفس اللي `adoptMember` بيكتبه (المشفّر + التفضيل)، من غير
        // ما نمر على بوابة الربط ولا على رقم سري.
        SecureStore.put(ctx, "role", Role.REP.key)
        prefs().edit().putString("role", Role.REP.key).apply()
        StoreInfo.setDeviceMemberId(ctx, id!!)
        StoreInfo.invalidateRole()
        assertEquals("الجهاز بقى مندوب", Role.REP.key, StoreInfo.role(ctx))
        assertEquals("والعضو المربوط مندوب", Role.REP.key, StoreInfo.roleOf(ctx).key)
        assertFalse("مفيش رقم سري على الجهاز", StoreInfo.hasRolePin(ctx))
        // قبل: القاعدة المفتوحة بتفلتر (مندوب)
        assertTrue("المندوب بيفلتر على شغله", db.repScope.filtering)

        paidLicense()

        // **الشرط اللي الكود بيفحصه بالحرف** قبل ما يسترد — لو الفشل رجع، السطر ده بيقول السبب
        // في رسالة واحدة: الترخيص ولا الدور ولا الرقم السري ولا يوم استرداد قديم.
        val status = LicenseStore.status(ctx)
        assertTrue(
            "الاسترداد لازم يكون مستحق — الترخيص: $status · الدور: ${StoreInfo.role(ctx)}" +
                " · رقم سري: ${StoreInfo.hasRolePin(ctx)}" +
                " · استرداد قديم: ${StoreInfo.ownerRecoveryAt(ctx)}",
            Entitlements.ownershipRecoveryDue(
                entitlement = status,
                role = StoreInfo.roleOf(ctx),
                pinSet = StoreInfo.hasRolePin(ctx),
                alreadyDone = StoreInfo.ownerRecoveryAt(ctx) != null,
            ),
        )

        StoreInfo.applyOwnershipRecovery(ctx)

        assertEquals(Role.OWNER.key, StoreInfo.role(ctx))
        // **بعد**: القاعدة المفتوحة نفسها بقت مالك — من غير إعادة تشغيل
        assertFalse("القاعدة المفتوحة لازم تتحدّث كمان", db.repScope.filtering)
    }
}
