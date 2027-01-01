package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **الصلاحيات وكود الدخول في القاعدة والنسخة** (١ يناير ٢٠٢٧):
 * ١. الصلاحية بتتكتب وتتقرا، و`allowedFor` بيتغيّر بها.
 * ٢. كود العضو بيتخزن **هاش بس** — النص الصريح مش في القاعدة ولا في ملف النسخة.
 * ٣. الفريق والصلاحيات والسجل بيرجعوا بعد النسخة (تصدير → استيراد في قاعدة تانية).
 */
class PermissionsBackupTest {

    private class Bench(val file: File, val store: BackupStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-perm", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return Bench(file, store)
    }

    private fun num(v: Any?): Double = (v as? Number)?.toDouble() ?: 0.0

    @Test
    fun permissionIsStoredAndChangesTheDecision() {
        val b = bench()
        val person = Person("u1", "مندوب", Role.REP)
        // «العملاء» مفتوح للمندوب افتراضيًا، ومش مقفول على حد فوقه (قاعدة ٢٦ ديسمبر).
        assertTrue("الافتراضي: العملاء مفتوحين", allowedFor(b.store.permissionRows(), person, "customers"))

        assertNull(b.store.setPermission(Role.OWNER, "role", "rep", "customers", false))
        assertFalse("بعد القفل", allowedFor(b.store.permissionRows(), person, "customers"))
        assertEquals(false, b.store.permissionRows().roles["rep:customers"])

        // مسح الصف بيرجّع الحكم لافتراضي الدور
        assertNull(b.store.setPermission(Role.OWNER, "role", "rep", "customers", null))
        assertTrue(allowedFor(b.store.permissionRows(), person, "customers"))
    }

    @Test
    fun memberCodeIsStoredAsHashOnly() {
        val b = bench()
        b.store.saveMember("سعيد", "01000000000", Role.REP, id = "member-1")
        assertNull(b.store.setMemberCode(Role.OWNER, "member-1", "4821", null))

        val row = b.store.dumpQuery("SELECT code_hash, COALESCE(code_created_ms,0) FROM members WHERE id = 'member-1'").first()
        val hash = row[0] as String
        assertEquals("هاش SHA-256", 64, hash.length)
        assertFalse("مفيش نص صريح", hash.contains("4821"))
        assertTrue(num(row[1]) > 0.0)

        val who = b.store.memberByCode("4821")
        assertNotNull("الكود الصح بيلاقي العضو", who)
        assertEquals("member-1", who!!.id)
        assertNull("الكود الغلط ما بيلاقيش", b.store.memberByCode("0000"))
    }

    @Test
    fun teamAndPermissionsComeBackFromTheBackup() {
        val a = bench()
        a.store.saveMember("سعيد", "01000000000", Role.SUPERVISOR, id = "member-1")
        a.store.setMemberCode(Role.OWNER, "member-1", "4821", null)
        a.store.setPermission(Role.OWNER, "role", "supervisor", "cheques", true)

        val out = ByteArrayOutputStream()
        a.store.exportBackup(out)

        val b = bench()
        b.store.importBackup(ByteArrayInputStream(out.toByteArray()))

        assertEquals("الأعضاء رجعوا", 1, b.store.members().size)
        assertEquals("سعيد", b.store.members().first().name)
        assertEquals(Role.SUPERVISOR, b.store.members().first().role)
        assertTrue("الصلاحية رجعت", b.store.permissionRows().roles["supervisor:cheques"] == true)
        assertNotNull("الكود اشتغل بعد النسخة", b.store.memberByCode("4821"))
        assertFalse("النص الصريح مش في الملف", String(out.toByteArray(), Charsets.UTF_8).contains("\"4821\""))
    }
}
