package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **نقل الملكية** (٢ يناير ٢٠٢٧): من عضو مالك لعضو تاني، برقم صاحب الحساب.
 *
 * الرسايل في الكود كانت بتقول «الملكية بتتنقل من زر نقل الملكية» والزر مكانش موجود. القواعد
 * اللي بيتأكد منها الاختبار: صاحب الحساب بس · برقمه السري · الجهاز مربوط بعضو **مالك** ·
 * اللي بياخد الملكية عضو موجود ومش مقفول · **اللي ينزل مدير مش يتشال**.
 */
class OwnershipTransferTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-transfer", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun BackupStore.member(name: String, roleKey: String, phone: String): String {
        val (id, error) = addMember(Role.OWNER, name, phone, roleKey)
        assertNull(error)
        return id!!
    }

    @Test
    fun the_owner_becomes_manager_and_the_member_becomes_owner() {
        val s = bench()
        val owner = s.member("صاحب الحساب", Role.OWNER.key, "01000000201")
        val target = s.member("مدير الشركة", Role.MANAGER.key, "01000000202")
        assertNull(s.transferOwnership(Role.OWNER, owner, target, pinOk = true))
        assertEquals("اللي كان مالك بقى مدير", Role.MANAGER.key, s.members().first { it.id == owner }.roleKey)
        assertEquals("واللي اتنقلت له بقى مالك", Role.OWNER.key, s.members().first { it.id == target }.roleKey)
        assertTrue("مفيش عضو اتشال", s.members().any { it.id == owner } && s.members().any { it.id == target })
    }

    @Test
    fun the_owner_cannot_transfer_to_himself() {
        val s = bench()
        val owner = s.member("صاحب الحساب", Role.OWNER.key, "01000000203")
        assertNotNull("لنفسه مرفوض", s.transferOwnership(Role.OWNER, owner, owner, pinOk = true))
        assertEquals(Role.OWNER.key, s.members().first { it.id == owner }.roleKey)
    }

    @Test
    fun a_wrong_pin_changes_nothing() {
        val s = bench()
        val owner = s.member("صاحب الحساب", Role.OWNER.key, "01000000204")
        val target = s.member("مدير", Role.MANAGER.key, "01000000205")
        assertNotNull("رقم غلط مرفوض", s.transferOwnership(Role.OWNER, owner, target, pinOk = false))
        assertEquals(Role.OWNER.key, s.members().first { it.id == owner }.roleKey)
        assertEquals(Role.MANAGER.key, s.members().first { it.id == target }.roleKey)
    }

    @Test
    fun a_device_that_is_not_linked_to_a_member_cannot_transfer() {
        val s = bench()
        val target = s.member("مدير", Role.MANAGER.key, "01000000206")
        assertNotNull("جهاز مش مربوط مرفوض", s.transferOwnership(Role.OWNER, null, target, pinOk = true))
        assertNotNull(s.transferOwnership(Role.OWNER, "  ", target, pinOk = true))
        assertEquals(Role.MANAGER.key, s.members().first { it.id == target }.roleKey)
    }

    @Test
    fun the_linked_member_must_be_the_owner() {
        val s = bench()
        val rep = s.member("مندوب", Role.REP.key, "01000000207")
        val target = s.member("مدير", Role.MANAGER.key, "01000000208")
        assertNotNull("مش مالك مرفوض", s.transferOwnership(Role.OWNER, rep, target, pinOk = true))
        assertEquals(Role.MANAGER.key, s.members().first { it.id == target }.roleKey)
    }

    @Test
    fun a_locked_member_cannot_receive_the_ownership() {
        val s = bench()
        val owner = s.member("صاحب الحساب", Role.OWNER.key, "01000000209")
        val target = s.member("مدير", Role.MANAGER.key, "01000000210")
        assertNull(s.setMemberLocked(Role.OWNER, target, true))
        assertNotNull("مقفول مرفوض", s.transferOwnership(Role.OWNER, owner, target, pinOk = true))
        assertEquals(Role.OWNER.key, s.members().first { it.id == owner }.roleKey)
    }

    @Test
    fun only_the_owner_can_transfer() {
        val s = bench()
        val owner = s.member("صاحب الحساب", Role.OWNER.key, "01000000211")
        val target = s.member("مدير", Role.MANAGER.key, "01000000212")
        assertNotNull("المدير ما ينقلش", s.transferOwnership(Role.MANAGER, owner, target, pinOk = true))
        assertEquals(Role.OWNER.key, s.members().first { it.id == owner }.roleKey)
    }

    @Test
    fun the_transfer_is_in_the_activity_log() {
        val s = bench()
        val owner = s.member("صاحب الحساب", Role.OWNER.key, "01000000213")
        val target = s.member("مدير", Role.MANAGER.key, "01000000214")
        assertNull(s.transferOwnership(Role.OWNER, owner, target, pinOk = true))
        assertTrue(s.logFor("member-$owner").any { it.action.contains("نقل الملكية") })
        assertTrue(s.logFor("member-$target").any { it.action.contains("نقل الملكية") })
    }
}
