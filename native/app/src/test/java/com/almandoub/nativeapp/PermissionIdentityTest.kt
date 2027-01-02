package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **عيب ٤٢**: الرفض لازم يمشي على نفس مسار `can()` — صفوف الصلاحيات المحفوظة ووظيفة العضو
 * الحقيقية. قبل الإصلاح كان بيبعت `PermissionRows()` فاضية و`Person("local","local")`، فالشاشة
 * كانت بتقول «مقفول» بعد ما المالك يفتحها، والعكس.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class PermissionIdentityTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    /** جهاز ماسكه محاسب: عضوية في الجدول + ربط الجهاز بيها. */
    private fun deviceAs(s: BackupStore, role: Role): String {
        val (id, error) = s.addMember(Role.OWNER, "عضو ${role.label}", "01000000009", role.key)
        assertNull(error)
        assertNotNull(id)
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        // **ربط مباشر** (٢ يناير ٢٠٢٧): التست بتقيس هوية العضو وصلاحياته، مش بوابة الكود —
        // والربط بقى بينزّل الدور ومحتاج رقم صاحب الحساب (عيب ٤٥).
        StoreInfo.setDeviceMemberId(ctx, id!!)
        StoreInfo.invalidateRole()
        return id
    }

    @Test
    fun a_saved_row_opens_settings_for_the_accountant() {
        val s = store()
        deviceAs(s, Role.ACCOUNTANT)
        // المحاسب مقفول عليه الإعدادات افتراضيًا
        assertNotNull(StoreInfo.refusalForPermission(ctx, "settings"))
        // المالك فتحها له
        assertNull(s.setPermission(Role.OWNER, "role", Role.ACCOUNTANT.key, "settings", true))
        // **الشاشة بقت تفتح** — قبل الإصلاح كانت لسه بتقول مقفول
        assertNull(StoreInfo.refusalForPermission(ctx, "settings"))
        // و`can` بيقول نفس الكلام
        assertEquals(true, StoreInfo.can(ctx, "settings"))
    }

    @Test
    fun a_saved_row_closes_settings_for_the_manager() {
        val s = store()
        deviceAs(s, Role.MANAGER)
        // المدير مفتوح عليه الإعدادات افتراضيًا
        assertNull(StoreInfo.refusalForPermission(ctx, "settings"))
        // المالك قفلها عليه
        assertNull(s.setPermission(Role.OWNER, "role", Role.MANAGER.key, "settings", false))
        // **الشاشة بقت تتقفل** — قبل الإصلاح كانت لسه بتفتح
        assertNotNull(StoreInfo.refusalForPermission(ctx, "settings"))
        assertEquals(false, StoreInfo.can(ctx, "settings"))
    }

    @Test
    fun a_name_row_for_the_device_member_is_the_last_word() {
        val s = store()
        val id = deviceAs(s, Role.REP)
        // تخصيص بالاسم للعضو اللي ماسك الجهاز
        assertNull(s.setPermission(Role.OWNER, "user", id, "backup", true))
        assertNull(StoreInfo.refusalForPermission(ctx, "backup"))
        assertEquals(true, StoreInfo.can(ctx, "backup"))
    }
}
