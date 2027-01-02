package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **الأمان** (طلب مينا ٢ يناير ٢٠٢٧): الرقم السري مُهشَّر بملح · القفل بعد مدة · ومفيش كود
 * استرجاع (الاسترجاع بقفل شاشة الموبايل). ومفيش أي مسح بيانات في أي حالة.
 */
class SecurityTest {

    @Test
    fun a_the_pin_is_hashed_with_its_own_salt_and_never_stored_plain() {
        val a = Security.newPin("1234")!!
        val b = Security.newPin("1234")!!
        assertNotEquals("نفس الرقم طلع نفس الهش — الملح مش شغال", a.hash, b.hash)
        assertTrue(Security.matches("1234", a))
        assertFalse(Security.matches("1235", a))
        assertFalse("الهش نفسه ما يبقاش الرقم", a.hash.contains("1234"))
    }

    @Test
    fun b_only_four_to_six_digits_are_accepted() {
        assertTrue(Security.validPin("1234"))
        assertTrue(Security.validPin("123456"))
        assertFalse(Security.validPin("123"))
        assertFalse(Security.validPin("1234567"))
        assertFalse(Security.validPin("12a4"))
        assertFalse(Security.validPin("١٢٣٤"))
        assertNull(Security.newPin("123"))
    }

    @Test
    fun c_there_is_no_recovery_code_at_all() {
        // مينا رفض كود الاسترجاع: «لا ممكن الرقم يضيع اللي من ثمان ارقام». الاسترجاع بقفل شاشة
        // الموبايل (device credential)، فمفيش كود في الكود ولا في القاعدة.
        assertEquals(
            "مفيش أي دالة استرجاع في Security",
            emptyList<String>(),
            Security::class.java.methods.map { it.name }.filter { it.contains("recovery", true) || it.contains("Recovery") },
        )
    }

    @Test
    fun d_the_lock_delay_options_are_the_four_mena_asked_for() {
        assertEquals(listOf("فورًا", "دقيقة", "٥ دقايق", "٣٠ دقيقة"), Security.LockAfter.entries.map { it.label })
        val now = 10_000_000L
        // «فورًا» = أي وقت بعد آخر نشاط
        assertTrue(Security.shouldLock(now, now - 1, Security.LockAfter.IMMEDIATELY))
        assertFalse(Security.shouldLock(now, now - 30_000, Security.LockAfter.ONE_MINUTE))
        assertTrue(Security.shouldLock(now, now - 60_000, Security.LockAfter.ONE_MINUTE))
        assertTrue(Security.shouldLock(now, now - 6 * 60_000, Security.LockAfter.FIVE_MINUTES))
        assertFalse(Security.shouldLock(now, now - 10 * 60_000, Security.LockAfter.THIRTY_MINUTES))
        // ساعة رجعت لورا: ما بنقفلش على المستخدم
        assertFalse(Security.shouldLock(now, now + 5_000, Security.LockAfter.IMMEDIATELY))
        // مفيش آخر نشاط = مفيش قفل
        assertFalse(Security.shouldLock(now, 0L, Security.LockAfter.IMMEDIATELY))
    }
}
