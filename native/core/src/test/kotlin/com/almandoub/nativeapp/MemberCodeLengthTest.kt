package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **طول كود الدخول** (٢ يناير ٢٠٢٧): رقم واحد في الاتنين.
 *
 * `setMemberCode` كان بيقبل ٤ حروف و`JoinActivity` بيرفض أقل من ٦ — يعني كود ٤-٥ بيتحفظ
 * ومستحيل حد يدخل بيه. الاختبار بيثبت إن الأقل من ٦ بيترفض من المصدر.
 */
class MemberCodeLengthTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-membercodelen", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    @Test
    fun a_short_code_is_refused_at_the_source() {
        val s = bench()
        val (id, _) = s.addMember(Role.OWNER, "مندوب", "01000000041", Role.REP.key)
        assertNotNull("٤ أرقام مرفوضة", s.setMemberCode(Role.OWNER, id!!, "1234", null))
        assertNotNull("٥ أرقام مرفوضة", s.setMemberCode(Role.OWNER, id, "12345", null))
        assertNull("٦ أرقام مقبولة", s.setMemberCode(Role.OWNER, id, "123456", null))
        assertEquals("والكود بيفتح العضو", id, s.memberByCode("123456")?.id)
    }
}
