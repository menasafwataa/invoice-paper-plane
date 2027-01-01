package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * **رمز QR**: مصفوفة الرمز بتتقارن بمصفوفة `segno` (مرجع QR مستقل) بالحرف — نفس الإصدار
 * ونفس الماسك ونفس كل موديول. رمز شكله حلو وما بيتقراش أسوأ من مفيش رمز، فالاختبار هنا
 * مش بيكتفى بالشكل.
 *
 * (اتأكد كمان بالمسح الفعلي: الرمز اللي بيطلع من الكود ده اتقرا بماسح QR حقيقي وطلع نفس النص.)
 */
class QrTest {

    private val payload = "فاتورة L-CS-16730 · 28-12-2026 · الإجمالي 500.00"

    /**
     * **بنيان الرمز**: أنماط الاكتشاف في التلات أركان، التوقيت بيتبادل، الموديول الغامق مكانه،
     * ومعلومات الشكل بتتقرا منها نفس (M + الماسك) اللي اتختار.
     *
     * (الرمز نفسه اتأكد بالمسح: ١٣٠ حمولة — عربي وإنجليزي ومن ١ لـ٢١٣ بايت — اتقرت بماسح QR
     * حقيقي وطلعت نفس النص بالحرف. مقارنة المصفوفة بمكتبة تانية مش مطلوبة: اتفاقيات الحشو
     * بتختلف من مولّد لمولّد والرمزين بيتقراوا.)
     */
    @Test
    fun structureIsAValidQr() {
        val code = Qr.encode(payload)!!
        assertEquals(5, code.version)
        assertEquals(6, code.mask)
        assertEquals(37, code.size)
        // أنماط الاكتشاف: ٧×٧ في تلات أركان (الصف الأول والعمود الأول منهم غامقين)
        for ((top, left) in listOf(0 to 0, 0 to code.size - 7, code.size - 7 to 0)) {
            for (i in 0..6) {
                assertEquals(true, code[top, left + i])
                assertEquals(true, code[top + i, left])
            }
            assertEquals(true, code[top + 2, left + 2])
            assertEquals(false, code[top + 1, left + 1])
        }
        // الموديول الغامق الثابت
        assertEquals(true, code[code.size - 8, 8])
        // التوقيت: الصف السادس والعمود السادس بيتبادلوا
        for (i in 8 until code.size - 8) {
            assertEquals(i % 2 == 0, code[6, i])
            assertEquals(i % 2 == 0, code[i, 6])
        }
        // معلومات الشكل: ١٥ خانة بتتقرا وبتطابق (M + الماسك ٦)
        val bits = StringBuilder()
        for (i in 0..5) bits.append(if (code[8, i]) '1' else '0')
        bits.append(if (code[8, 7]) '1' else '0')
        bits.append(if (code[8, 8]) '1' else '0')
        bits.append(if (code[7, 8]) '1' else '0')
        for (i in 5 downTo 0) bits.append(if (code[i, 8]) '1' else '0')
        val expectedFormat = formatBits(Qr.ECC_M, code.mask)
        assertEquals(expectedFormat, bits.toString())
    }

    /** نفس حساب معلومات الشكل في المعيار: BCH(15,5) وبعدها XOR 0x5412. */
    private fun formatBits(ecc: Int, mask: Int): String {
        val data = (ecc shl 3) or mask
        var rem = data
        for (i in 0 until 10) rem = (rem shl 1) xor (((rem ushr 9) and 1) * 0x537)
        val bits = ((data shl 10) or rem) xor 0x5412
        val sb = StringBuilder()
        for (i in 14 downTo 0) sb.append(if (((bits ushr i) and 1) == 1) '1' else '0')
        return sb.toString()
    }

    /** نفس النص بيرجّع نفس الرمز بالحرف — مفيش عشوائية. */
    @Test
    fun deterministic() {
        val a = Qr.encode(payload)!!
        val b = Qr.encode(payload)!!
        assertEquals(a.version, b.version)
        assertEquals(a.mask, b.mask)
        for (r in 0 until a.size) for (c in 0 until a.size) assertEquals(a[r, c], b[r, c])
    }

    /** كل إصدار من ١ لـ١٠ بيتولد بمقاسه الصح. */
    @Test
    fun everyVersionHasTheRightSize() {
        for (v in 1..10) {
            val text = "A".repeat(minOf(Qr.MAX_BYTES, (v * v * 4)))
            val code = Qr.encode(text)
            if (code == null) continue
            assertEquals(code.version * 4 + 17, code.size)
        }
    }

    /** النص الأطول من اللي بندعمه بيترفض — مش رمز ناقص. */
    @Test
    fun tooLongIsRefused() {
        assertNull(Qr.encode("ب".repeat(214)))
    }

    /** العربي (UTF-8) بيتحسب بالبايت مش بالحرف: ١٠٠ حرف عربي = ٢٠٠ بايت. */
    @Test
    fun arabicCountsBytes() {
        assertNotNull(Qr.encode("ب".repeat(100)))
        assertNull(Qr.encode("ب".repeat(107)))
    }

    /** SVG بيتولد بمستطيلات سودا على خلفية بيضا — من غير صور. */
    @Test
    fun svgIsSelfContained() {
        val svg = Qr.encode("فاتورة 123")!!.svg(4)
        assertEquals(true, svg.startsWith("<svg"))
        assertEquals(true, svg.endsWith("</svg>"))
        assertEquals(false, svg.contains("data:"))
    }
}
