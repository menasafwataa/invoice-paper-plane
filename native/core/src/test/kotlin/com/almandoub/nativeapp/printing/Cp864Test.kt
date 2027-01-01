package com.almandoub.nativeapp.printing

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **تحويل العربي لبايتات الصفحة (CP864)** — البايتات متقارنة بالجدول المرجعي:
 * ف = 0xBA · ا = 0xC7 · ت = 0xAA · و = 0xE8 · ر = 0xD1 · ة = 0xC9.
 *
 * والاختبار بيحرس الحقيقة اللي بنيت عليها الطباعة: الصفحة دي **مش شايلة** أ · إ · ئ،
 * فالعربي بيروح على الصورة.
 */
class Cp864Test {

    @Test
    fun arabic_word_maps_to_the_reference_bytes() {
        assertArrayEquals(
            byteArrayOf(0xBA.toByte(), 0xC7.toByte(), 0xAA.toByte(), 0xE8.toByte(), 0xD1.toByte(), 0xC9.toByte()),
            Cp864.encode("فاتورة"),
        )
    }

    @Test
    fun latin_digits_and_punctuation_are_ascii() {
        val bytes = Cp864.encode("ABC 123-45.6")!!
        assertEquals("ABC 123-45.6", String(bytes, Charsets.US_ASCII))
    }

    /** أ · إ · ئ مش في الصفحة — التحويل بيرجّع null مش بايت غلط. */
    @Test
    fun letters_the_page_cannot_carry_return_null() {
        assertNull(Cp864.encode("أحمد"))
        assertNull(Cp864.encode("إجمالي"))
        assertNull(Cp864.encode("شكراً"))
        assertFalse(Cp864.canEncode("أحمد"))
    }

    /** لام + ألف بتتحوّل للشكل الواحد اللي في الصفحة. */
    @Test
    fun lam_alef_ligature_uses_one_byte() {
        assertArrayEquals(byteArrayOf(0x9D.toByte()), Cp864.encode("لا"))
        assertArrayEquals(byteArrayOf(0x99.toByte()), Cp864.encode("لأ"))
        assertArrayEquals(byteArrayOf(0xF9.toByte()), Cp864.encode("لآ"))
    }

    @Test
    fun arabic_digits_map_to_their_own_bytes() {
        assertArrayEquals(byteArrayOf(0xB0.toByte()), Cp864.encode("٠"))
        assertArrayEquals(byteArrayOf(0xB9.toByte()), Cp864.encode("٩"))
    }

    @Test
    fun every_arabic_letter_needs_joining() {
        assertTrue(Cp864.needsJoining("فاتورة"))
        assertTrue(Cp864.needsJoining("الحساب السابق"))
        assertFalse(Cp864.needsJoining("1,234.00"))
        assertFalse(Cp864.needsJoining("Total: 1,234.00"))
    }
}
