package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** **قواعد الفريق**: المالك بس بيغيّر الأدوار ويشيل أعضاء، وكل رفض بيقول سببه. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class TeamTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    @Test
    fun the_owner_adds_and_promotes_and_a_manager_cannot() {
        val s = store()
        val id = s.addMember(Role.OWNER, "أحمد", "01000000000").first!!
        assertEquals(1, s.members().size)
        assertEquals(Role.REP, s.members().first().role)

        // المالك بيرقّي لمشرف
        assertNull(s.setMemberRole(Role.OWNER, id, Role.SUPERVISOR))
        assertEquals(Role.SUPERVISOR, s.members().first().role)

        // المدير ما يقدرش
        assertEquals("تغيير الأدوار لصاحب الحساب بس.", s.setMemberRole(Role.MANAGER, id, Role.REP))
        assertEquals(Role.SUPERVISOR, s.members().first().role)

        // ومفيش حد بياخد الملكية من هنا
        assertNotNull(s.setMemberRole(Role.OWNER, id, Role.OWNER))
        assertEquals(Role.SUPERVISOR, s.members().first().role)
    }

    @Test
    fun lock_and_unlock_and_removal() {
        val s = store()
        val id = s.addMember(Role.OWNER, "منى", "01111111111").first!!
        assertNull(s.setMemberLocked(Role.OWNER, id, true))
        assertTrue(s.members().first().locked)
        assertNull(s.setMemberLocked(Role.OWNER, id, false))
        assertTrue(!s.members().first().locked)

        // المدير ما بيشيلش
        assertNotNull(s.removeMember(Role.MANAGER, id, isSelf = false))
        assertEquals(1, s.members().size)
        // المالك بيشيل، بس مش نفسه
        assertNotNull(s.removeMember(Role.OWNER, id, isSelf = true))
        assertEquals(1, s.members().size)
        assertNull(s.removeMember(Role.OWNER, id, isSelf = false))
        assertEquals(0, s.members().size)
    }
}
