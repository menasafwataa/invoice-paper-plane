package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **فلتر المستندات على الجهاز نفسه** (٢ يناير ٢٠٢٧) — شرطين بس: الجهاز مربوط بعضو، والعضو مش
 * المالك.
 *
 * الاختبار بيمشي الحلقة زي ما المالك بيعملها: يضيف عضو، والعضو يدخل بكوده — وبعدها يشوف الفلتر
 * اشتغل فعلًا (`StoreInfo.repScope` · `StoreInfo.canSee`). **عضو واحد كفاية**: صاحب الحساب مش صف
 * في `members`، والشرط الزيادة كان بيخلّي الفلتر مقفول والمندوب يشوف مستندات المالك.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class DocumentFilterTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun one_rep_linked_by_code_is_enough_to_turn_the_filter_on() {
        val db = AndroidDb.get(ctx)
        // شركة فاضية
        assertTrue("مفيش أعضاء", StoreInfo.isLocalOnly(ctx))
        assertFalse(StoreInfo.repScope(ctx).filtering)

        val (repId, e) = db.addMember(Role.OWNER, "مندوب", "01000000001", Role.REP.key)
        assertNull(e)
        assertTrue("الجهاز لسه مش مربوط", StoreInfo.isLocalOnly(ctx))

        // المندوب بيدخل بكوده على جهازه
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        assertNull(StoreInfo.adoptMember(ctx, repId!!, Role.REP.key, ownerPin = "123456"))
        assertFalse("جهاز مربوط بمندوب", StoreInfo.isLocalOnly(ctx))
        assertTrue("القاعدة المفتوحة بتفلتر", db.repScope.filtering)
        assertTrue(StoreInfo.repScope(ctx).filtering)
        assertFalse("مستند مندوب تاني مخفي", StoreInfo.canSee(ctx, "member-other"))
        assertTrue("مستنده هو", StoreInfo.canSee(ctx, repId))
    }

    @Test
    fun a_linked_owner_device_never_filters() {
        val db = AndroidDb.get(ctx)
        val (ownerId, e) = db.addMember(Role.OWNER, "صاحب الحساب", "01000000012", Role.OWNER.key)
        assertNull(e)
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        assertNull(StoreInfo.adoptMember(ctx, ownerId!!, Role.OWNER.key, ownerPin = "123456"))
        assertTrue("جهاز المالك ما بيتقفلش عليه حاجة", StoreInfo.isLocalOnly(ctx))
        assertFalse(StoreInfo.repScope(ctx).filtering)
    }

    @Test
    fun a_linked_accountant_still_sees_every_document() {
        val db = AndroidDb.get(ctx)
        val (accId, e) = db.addMember(Role.OWNER, "محاسب", "01000000022", Role.ACCOUNTANT.key)
        assertNull(e)
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        assertNull(StoreInfo.adoptMember(ctx, accId!!, Role.ACCOUNTANT.key, ownerPin = "123456"))
        assertFalse("جهاز مربوط", StoreInfo.isLocalOnly(ctx))
        assertFalse("المحاسب بيشوف الدفاتر كلها", StoreInfo.repScope(ctx).filtering)
        assertTrue(StoreInfo.canSee(ctx, "member-anyone"))
    }
}
