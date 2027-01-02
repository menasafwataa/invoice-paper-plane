package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **بوابة شاشة الصلاحيات** (٢ يناير ٢٠٢٧): المفتاح `users` + مالك أو مدير، والفحص في `onCreate`
 * مش جوه الشاشة.
 *
 * كانت مقطوعة من تلات نواحي: الشاشة بتتفتح من أي Intent مباشر (البوابة كانت كلام جوه `render`)،
 * والمدير كان مقفول عليها رغم إن القاعدة بتسمحله، وعضو بمفتاح `users` مفتوح كان بيدخل ويشتغل
 * وبعدين الحفظ بيترفض — فخّ. دلوقتي أي حد مش مالك ولا مدير الشاشة بتقفل في وشه بالسبب.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class PermissionsGateTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun closes(): Boolean {
        val controller = Robolectric.buildActivity(PermissionsActivity::class.java).create()
        return controller.get().isFinishing
    }

    @Test
    fun a_rep_cannot_open_the_permissions_screen() {
        val db = AndroidDb.get(ctx)
        val (repId, e) = db.addMember(Role.OWNER, "مندوب", "01000000031", Role.REP.key)
        assertNull(e)
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        // ربط مباشر: التست بتقيس بوابة الشاشة مش بوابة الكود (عيب ٤٥).
        StoreInfo.setDeviceMemberId(ctx, repId!!)
        StoreInfo.invalidateRole()
        assertFalse("مندوب ما بيفتحش الصلاحيات", StoreInfo.can(ctx, "users"))
        assertTrue("الشاشة لازم تقفل نفسها", closes())
    }

    @Test
    fun a_custom_role_with_the_users_key_open_still_cannot_open_it() {
        val db = AndroidDb.get(ctx)
        // **اسم فريد لكل تشغيل**: القاعدة على القرص بتفضل بين التستات في نفس الجلسة، والاسم
        // المكرر بيرجع «فيه وظيفة بنفس الاسم» — والتست بيسقط على حاجة مالهاش علاقة بالبوابة.
        val (error, key) = db.addRole(Role.OWNER, "مندوب ميداني ${System.nanoTime()}", emptyMap())
        assertNull(error)
        assertNull(db.setPermission(Role.OWNER, "role", key!!, "users", true))
        val (id, e) = db.addMember(Role.OWNER, "ميداني", "01000000033", key)
        assertNull(e)
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        // ربط مباشر بوظيفة مخصّصة — بوابة الشاشة هي المقيسة.
        StoreInfo.setDeviceMemberId(ctx, id!!)
        StoreInfo.invalidateRole()
        // المفتاح مفتوح للوظيفة، بس مش شاشة صلاحيات لنفسه — البوابة تقفل من الأول
        assertTrue("المفتاح مفتوح", StoreInfo.can(ctx, "users"))
        assertTrue("بس الشاشة تقفل", closes())
    }

    @Test
    fun a_custom_role_member_is_not_the_owner_for_screen_gates() {
        // **الثغرة اللي كانت**: الجهاز المربوط بعضو بوظيفة مخصّصة كان `roleOf` بيرجّع مالك
        // (التفضيل ما اتغيّرش)، فكل بوابة بتسأل `capabilities(roleOf(...))` كانت بتفتح له
        // شاشات المالك — ومنها شاشة الصلاحيات.
        val db = AndroidDb.get(ctx)
        val (error, key) = db.addRole(Role.OWNER, "مندوب ميداني ${System.nanoTime()}", emptyMap())
        assertNull(error)
        val (id, e) = db.addMember(Role.OWNER, "ميداني", "01000000101", key!!)
        assertNull(e)
        StoreInfo.setDeviceMemberId(ctx, id!!)
        StoreInfo.invalidateRole()
        assertEquals("الدور مش مالك", Role.REP, StoreInfo.roleOf(ctx))
        assertFalse("ومش مدير", capabilities(StoreInfo.roleOf(ctx)).manageCompany)
    }

    @Test
    fun a_manager_can_open_it_like_the_store_allows() {
        val db = AndroidDb.get(ctx)
        val (managerId, e) = db.addMember(Role.OWNER, "مدير", "01000000032", Role.MANAGER.key)
        assertNull(e)
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        // ربط مباشر بمدير — بوابة الشاشة هي المقيسة.
        StoreInfo.setDeviceMemberId(ctx, managerId!!)
        StoreInfo.invalidateRole()
        assertTrue("المدير عنده مفتاح users افتراضيًا", StoreInfo.can(ctx, "users"))
        assertFalse("المدير بيفتح الصلاحيات", closes())
    }
}
