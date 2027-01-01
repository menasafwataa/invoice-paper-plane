package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **الباركود لازم يتقرا**: الجدول والتحقق مش زينة — أي رقم غلط بيطلع باركود شكله سليم وما بيتقراش.
 * الاختبارات دي بتتحقق من الجدول نفسه (١١ موديول للرمز، ١٣ للوقوف) ومن التحقق بمثال منشور.
 */
class BarcodeTest {

    @Test
    fun every_symbol_is_eleven_modules_and_the_stop_is_thirteen() {
        // رمز البداية B معروف: 211214
        assertEquals("211214", Barcode.code128B("0").substring(0, 6))
        val pattern = Barcode.code128B("ABC-123")
        // (البداية + ٧ رموز + التحقق) × ١١ + ١٣ للوقوف
        assertEquals(11 * 9 + 13, Barcode.modules(pattern))
        assertTrue("بينتهي برمز الوقوف", pattern.endsWith(Barcode.STOP))
    }

    /** المثال المنشور: Start C · FNC1 · 42 18 40 20 50 · Code A · 16 ⇒ التحقق 92. */
    @Test
    fun the_checksum_matches_the_published_example() {
        val values = listOf(105, 102, 42, 18, 40, 20, 50, 101, 16)
        assertEquals(92, Barcode.checksum(values))
    }

    @Test
    fun a_digit_only_code_uses_code_c_and_is_shorter_than_code_b() {
        val c = Barcode.digits("1234567890")
        val b = Barcode.code128B("1234567890")
        assertTrue("Code C أقصر للأرقام", Barcode.modules(c) < Barcode.modules(b))
        assertEquals("لسه بينتهي بالوقوف", true, c.endsWith(Barcode.STOP))
        // عدد زوجي: ٥ رموز بيانات + بداية + تحقق + وقوف
        assertEquals(11 * 7 + 13, Barcode.modules(c))
    }

    @Test
    fun an_odd_digit_count_falls_back_to_code_b_instead_of_dropping_a_digit() {
        val p = Barcode.digits("12345")
        assertEquals(Barcode.code128B("12345"), p)
    }

    @Test
    fun bars_start_with_a_bar_and_alternate_by_the_widths() {
        val bars = Barcode.bars("212222")
        assertEquals(11, bars.size)
        assertTrue("أول موديول بار", bars[0])
        assertEquals("بارين بعده فراغ", false, bars[2])
    }
}
