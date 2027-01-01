package com.almandoub.nativeapp

import org.junit.Assert.assertArrayEquals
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

    /**
     * **صورة الكاميرا بتلف قبل القراءة**: الباركود الواقف مش بيتقري لو الكاميرا بعتت الصورة
     * بوضع الحساس — الاختبار ده بيثبت إن اللف بيرجع نفس البكسلات في مكانها الصح.
     */
    @Test
    fun a_camera_frame_is_rotated_to_upright_before_reading() {
        // ٢ عرض × ٣ طول، وكل بكسل قيمته رقمه
        val data = byteArrayOf(1, 2, 3, 4, 5, 6)

        val r90 = Barcode.rotateYuv(data, 2, 3, 90)
        assertEquals(3, r90.width)
        assertEquals(2, r90.height)
        assertArrayEquals("٩٠ مع عقارب الساعة: العمود الشمال من تحت لفوق", byteArrayOf(5, 3, 1, 6, 4, 2), r90.data)

        val r180 = Barcode.rotateYuv(data, 2, 3, 180)
        assertEquals(2, r180.width)
        assertEquals(3, r180.height)
        assertArrayEquals(byteArrayOf(6, 5, 4, 3, 2, 1), r180.data)

        val r270 = Barcode.rotateYuv(data, 2, 3, 270)
        assertEquals(3, r270.width)
        assertEquals(2, r270.height)
        assertArrayEquals(byteArrayOf(2, 4, 6, 1, 3, 5), r270.data)

        val same = Barcode.rotateYuv(data, 2, 3, 0)
        assertEquals(2, same.width)
        assertEquals(3, same.height)
        assertArrayEquals(data, same.data)
    }
}
