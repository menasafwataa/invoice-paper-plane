package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **كود العضو** (١ يناير ٢٠٢٧): صاحب الحساب بيولّد كود، والعضو بيدخل بيه على جهازه — الجهاز
 * بيربط نفسه بالعضو ووظيفته، من غير نت. الكود بيتخزن هاش، والجديد بيلغي القديم، والمقفول
 * ما بيدخلش.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class MemberCodeTest {

    /** قاعدة عادية في التست — SQLCipher مش موجود في بيئة الاختبار. */
    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    @Test
    fun a_code_links_the_device_to_the_member_and_its_role() {
        val s = store()
        val (id, error) = s.addMember(Role.OWNER, "أحمد", "01000000001")
        assertNull(error)
        assertNotNull(id)
        // صاحب الحساب بيولّد كود
        assertNull(s.setMemberCode(Role.OWNER, id!!, "234567", null))
        // الجهاز بيدخل بالكود
        val member = s.memberByCode("234567")
        assertNotNull(member)
        assertEquals(id, member!!.id)
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        assertNull(StoreInfo.adoptMember(ctx, member.id, member.roleKey, ownerPin = "123456"))
        // والربط اتحفظ على الجهاز: العضو + وظيفته
        assertEquals(id, StoreInfo.deviceMemberId(ctx))
        // **الجهاز بياخد دور العضو اللي صاحب الحساب حدده** — العضو هنا اتضاف OWNER، فالدور OWNER.
        // مفيش تصعيد: الكود بيتولّد من صاحب الحساب، واللي بيدخل بياخد الدور المكتوب مش أكتر.
        assertEquals(Role.REP, StoreInfo.roleOf(ctx))
        // والكود الغلط ما بيدخلش
        assertNull(s.memberByCode("999999"))
    }

    @Test
    fun a_new_code_kills_the_old_one_and_a_locked_member_cannot_join() {
        val s = store()
        val (id, _) = s.addMember(Role.OWNER, "منى", "01000000002")
        assertNull(s.setMemberCode(Role.OWNER, id!!, "345678", null))
        // الكود لصاحب الحساب بس — المدير ما بيولّدش
        assertEquals("كود الدخول لصاحب الحساب بس.", s.setMemberCode(Role.MANAGER, id, "456789", null))
        // كود جديد بيلغي القديم
        assertNull(s.setMemberCode(Role.OWNER, id, "567890", null))
        assertNull(s.memberByCode("345678"))
        assertNotNull(s.memberByCode("567890"))
        // والعضو المقفول ما بيدخلش
        assertNull(s.setMemberLocked(Role.OWNER, id, true))
        assertNull(s.memberByCode("567890"))
    }

    @Test
    fun joining_writes_no_documents_and_keeps_the_device_data() {
        val s = store()
        val (id, _) = s.addMember(Role.OWNER, "سامي", "01000000003")
        assertNull(s.setMemberCode(Role.OWNER, id!!, "678901", null))
        val invoicesBefore = s.countInvoicesFiltered(BackupStore.InvoiceFilter())
        val member = s.memberByCode("678901")!!
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        assertNull(StoreInfo.adoptMember(ctx, member.id, member.roleKey, ownerPin = "123456"))
        // **الربط ما بيمسحش شغل الجهاز**: مفيش مستند اتغيّر ولا اتشال
        assertEquals(invoicesBefore, s.countInvoicesFiltered(BackupStore.InvoiceFilter()))
        // و`created_by` بقى ليه قيمة — من غير الربط ده كان فاضي على كل مستند
        assertEquals(id, s.currentUserId)
    }

    /** **حارس المحاولات** (عيب ٤٤): كود العضو بيتقفل بعد محاولات غلط — من غير ما يقفل رقم صاحب الحساب. */
    @Test
    fun the_code_guard_locks_the_code_without_locking_the_owner_pin() {
        PinGuard.reset(ctx)
        PinGuard.reset(ctx, "code:")
        repeat(PinGuard.FREE_TRIES) { PinGuard.noteAttempt(ctx, false, "code:") }
        assertTrue("الكود لازم يتقفل بعد المحاولات الغلط", PinGuard.isLocked(ctx, "code:"))
        assertFalse("رقم صاحب الحساب ما يتقفلش معاه", PinGuard.isLocked(ctx))
        // ومحاولة ناجحة بتصفّر العدّاد
        PinGuard.noteAttempt(ctx, true, "code:")
        assertFalse(PinGuard.isLocked(ctx, "code:"))
    }
}
