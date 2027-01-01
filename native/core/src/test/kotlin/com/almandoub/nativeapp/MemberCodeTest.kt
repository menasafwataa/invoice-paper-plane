package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.TestDb
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.security.MessageDigest

/**
 * **كود دخول العضو بملح** (١ يناير ٢٠٢٧): الهش كان SHA-256 بلا ملح وبيتصدّر في النسخة
 * الاحتياطية — يعني نفس الكود على جهازين ليه نفس الهش، وجدول قيم جاهز يفتح أي كود قصير.
 *
 * اللي بيتقاس:
 * 1. الكود بيتخزن PBKDF2 بملح — مش نص، ومش SHA-256 بلا ملح.
 * 2. الدخول بالكود الصح بيفتح، والغلط لأ.
 * 3. الكود المكرر على عضو تاني بيترفض.
 * 4. **صف قديم بلا ملح** لسه بيفتح، وبيترقّى لملح أول دخول ناجح.
 */
class MemberCodeTest {

    private fun sha256Hex(s: String): String =
        MessageDigest.getInstance("SHA-256").digest(s.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    @Test
    fun member_code_is_salted_and_old_hashes_still_work() {
        val dir = TestDb.tempDir()
        val db = TestDb.open(File(dir, "team.db"))
        val store = db.store

        store.saveMember("محمد المندوب", "01000000001", Role.REP.key, id = "member-1")
        val id = "member-1"
        assertNull(store.setMemberCode(Role.OWNER, id, "4821", null))

        val row = db.sql.query("SELECT COALESCE(code_hash,''), COALESCE(code_salt,'') FROM members WHERE id = ?", listOf(id))
            .firstOrNull()
        val hash = row?.get(0) as? String ?: ""
        val salt = row?.get(1) as? String ?: ""
        assertTrue("الكود بيتخزن نص صريح؟", hash.isNotEmpty() && hash != "4821")
        assertTrue("مفيش ملح", salt.isNotBlank())
        assertTrue("الهش لسه SHA-256 بلا ملح", hash != sha256Hex("4821"))

        assertEquals("الدخول بالكود الصح", id, store.memberByCode("4821")?.id)
        assertNull("كود غلط فتح؟", store.memberByCode("0000"))

        // كود مكرر على عضو تاني
        store.saveMember("عضو تاني", "01000000002", Role.REP.key, id = "member-2")
        val other = "member-2"
        assertEquals("كود مكرر ما اترفضش", "الكود ده مستخدم لعضو تاني.", store.setMemberCode(Role.OWNER, other, "4821", null))

        // **صف قديم بلا ملح** — الهش القديم SHA-256، والترقية بتحصل عند أول دخول ناجح
        db.sql.exec("UPDATE members SET code_hash = ?, code_salt = NULL WHERE id = ?", listOf(sha256Hex("7391"), other))
        assertEquals("الصف القديم مش بيفتح", other, store.memberByCode("7391")?.id)
        val after = db.sql.query("SELECT COALESCE(code_hash,''), COALESCE(code_salt,'') FROM members WHERE id = ?", listOf(other))
            .firstOrNull()
        assertTrue("الصف القديم ما اترقّاش لملح", (after?.get(1) as? String ?: "").isNotBlank())
        assertEquals("بعد الترقية الكود لسه بيفتح", other, store.memberByCode("7391")?.id)
    }
}
