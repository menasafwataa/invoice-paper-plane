package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **مفتاح الوظيفة المخصّصة على الجهاز** (٢ يناير ٢٠٢٧).
 *
 * `adoptMember` كان بيكتب `Role.of(roleKey).key`، وأي مفتاح مش من السبعة بيرجع «مندوب». الصلاحيات
 * كانت صح (بتتقرا من `members.roleKey`)، بس تفضيلات الجهاز كانت بتقول مندوب — ولو الربط اتفك أو
 * العضو اتشال، الجهاز ينزل مندوب بصمت.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class AdoptMemberRoleTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun a_custom_role_key_is_kept_on_the_device_as_it_is() {
        val db = AndroidDb.get(ctx)
        val (error, key) = db.addRole(Role.OWNER, "مندوب ميداني ${System.nanoTime()}", emptyMap())
        assertNull(error)
        val (id, e) = db.addMember(Role.OWNER, "ميداني", "01000000051", key!!)
        assertNull(e)
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        assertNull(StoreInfo.adoptMember(ctx, id!!, key, ownerPin = "123456"))
        // **مش بنقرا `StoreInfo.role` هنا**: في Robolectric الـKeystore مش موجود، فـ`readRole`
        // بترجع «owner» مهما كتبنا — التست كان بيقيس الـfallback مش الكتابة. بنقيس القرار نفسه:
        // `Role.of` بترجّع مندوب لأي مفتاح مش من السبعة، و`keptRoleKey` بتحتفظ بالمفتاح زي ما هو.
        assertEquals("القديم: أي مفتاح مخصّص بيرجع مندوب", Role.REP.key, Role.of(key).key)
        assertEquals("الجديد: المفتاح زي ما هو في roles", key, StoreInfo.keptRoleKey(key))
        assertEquals("والصلاحيات من نفس المفتاح", key, StoreInfo.deviceMemberId(ctx)?.let { mid ->
            db.members().firstOrNull { it.id == mid }?.roleKey
        })
    }
}
