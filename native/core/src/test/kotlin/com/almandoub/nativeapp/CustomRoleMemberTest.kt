package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **عضو بوظيفة مخصّصة** (قرار مينا ١ يناير ٢٠٢٧): الوظيفة اللي المالك بيعملها بتتحط على الأعضاء
 * زي أي وظيفة أساسية، وصلاحياتها **بتبدأ من صفر** — المالك بيفتح اللي هو عايزه، ومفيش وراثة
 * من المندوب.
 */
class CustomRoleMemberTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-custom-member", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return store
    }

    @Test
    fun customRoleStartsClosedAndOpensOnlyWhatTheOwnerOpens() {
        val s = bench()
        val (err, key) = s.addRole(Role.OWNER, "مشرف مخزن", emptyMap())
        assertNull(err)
        val roleKey = key!!
        val person = Person("m-1", "عضو", Role.of(roleKey), roleKey = roleKey)

        val rows = s.permissionRows()
        for (k in PERMISSION_KEYS) {
            assertFalse("«${k.key}» مقفول افتراضيًا", allowedFor(rows, person, k.key))
        }

        // المالك بيفتح «المخزون» بس
        assertNull(s.setPermission(Role.OWNER, "role", roleKey, "stock", true))
        val after = s.permissionRows()
        assertTrue("المخزون مفتوح", allowedFor(after, person, "stock"))
        assertFalse("والتقارير لسه مقفولة", allowedFor(after, person, "reports"))

        // والوظيفة الأساسية لسه على افتراضياتها — المندوب بيفتح اللي مش في قايمة المقفول
        val rep = Person("m-2", "مندوب", Role.REP, roleKey = "rep")
        assertTrue("المندوب: العملاء مفتوحين", allowedFor(after, rep, "customers"))
        assertFalse("المندوب: الموردين مقفولين", allowedFor(after, rep, "suppliers"))
    }

    @Test
    fun ownerCanPutAMemberOnACustomRole() {
        val s = bench()
        val (err, key) = s.addRole(Role.OWNER, "كاشير الفرع", mapOf("expenses" to true))
        assertNull(err)
        val roleKey = key!!

        val (_, addErr) = s.addMember(Role.OWNER, "سعيد", "01000000000", roleKey)
        assertNull("العضو اتضاف بوظيفة مخصّصة: $addErr", addErr)
        val member = s.members().first { it.name == "سعيد" }
        assertEquals("وظيفته المخصّصة", roleKey, member.roleKey)
        assertEquals("واسمها بيظهر", "كاشير الفرع", member.roleName)

        // تغيير وظيفته لوظيفة مخصّصة تانية
        val (e2, key2) = s.addRole(Role.OWNER, "أمين مخزن فرع", emptyMap())
        assertNull(e2)
        assertNull(s.setMemberRole(Role.OWNER, member.id, key2!!))
        assertEquals(key2, s.members().first { it.name == "سعيد" }.roleKey)

        // مفتاح مش موجود = رسالة واضحة
        assertEquals("الوظيفة مش موجودة.", s.setMemberRole(Role.OWNER, member.id, "مش-موجودة"))
        assertEquals("الوظيفة مش موجودة.", s.addMember(Role.OWNER, "حد", "0100", "مش-موجودة").second)

        // وصاحب الحساب محمي
        val ownerId = s.saveMember("المالك", "0100", "owner", id = "owner-1")
        assertTrue(s.setMemberRole(Role.OWNER, ownerId, "rep")!!.contains("نقل الملكية"))
    }
}
