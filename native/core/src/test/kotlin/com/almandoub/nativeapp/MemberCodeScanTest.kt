package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.TestDb
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * **الدخول بالكود بيلف على الأعضاء — وبقف عند أول تطابق** (١ يناير ٢٠٢٧).
 *
 * الهش بقى PBKDF2-SHA256 بملح لكل عضو، فمفيش بحث بالهش في القاعدة: الدخول بيقارن مع كل عضو
 * بطريقته. المطلوب إنه **ما يكمّلش** بعد ما يلاقي التطابق — الأول كان بيكمّل على الكل بنفس
 * التكلفة.
 *
 * القياس هنا نسبي مش مطلق: تطابق من أول عضو لازم يبقى أسرع بكتير من لفة كاملة على عشرة.
 * (التست بيقيس سلوك الكود الحقيقي على قاعدة حقيقية، مش دالة مساعدة.)
 */
class MemberCodeScanTest {

    @Test
    fun login_stops_at_the_first_match_instead_of_hashing_every_member() {
        val db = TestDb.open(File(TestDb.tempDir(), "team-scan.db"))
        val store = db.store

        val codes = mutableListOf<String>()
        repeat(10) { i ->
            val id = "member-$i"
            store.saveMember("عضو $i", "01000000%03d".format(i), Role.REP.key, id = id)
            // // ٢ يناير ٢٠٢٧ — الطول بقى ٦ (0035v2). التست بيقيس الملح/الهش/الرجوع، مش الطول.
            val code = "48210$i"
            assertNull(store.setMemberCode(Role.OWNER, id, code, null))
            codes += code
        }

        // تسخين: لفة كاملة على كود مش موجود، عشان القياس ما يبقاش أول نداء في الـJVM.
        assertNull(store.memberByCode("000000"))

        // أول عضو في القاعدة ⇒ التطابق من أول هشّة
        val t0 = System.nanoTime()
        assertEquals("member-0", store.memberByCode(codes[0])?.id)
        val earlyMs = (System.nanoTime() - t0) / 1_000_000

        // كود مش موجود ⇒ لفة كاملة على العشرة
        val t1 = System.nanoTime()
        assertNull(store.memberByCode("999999"))
        val fullMs = (System.nanoTime() - t1) / 1_000_000

        assertTrue(
            "الوقوف عند أول تطابق مش شغال: $earlyMs مللي لأول عضو مقابل $fullMs مللي للفة كاملة",
            earlyMs * 3 < fullMs,
        )
    }
}
