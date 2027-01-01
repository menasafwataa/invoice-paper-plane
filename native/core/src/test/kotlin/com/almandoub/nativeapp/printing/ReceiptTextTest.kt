package com.almandoub.nativeapp.printing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **النص على الورقة**: عرض ٥٨ = ٣٢ حرف، وعرض ٨٠ = ٤٨ حرف، والسطر بيتقسم بالكلمة مش بالحرف،
 * والعربي بيرجّع سبب واضح بدل ما يطبع مقطّع.
 */
class ReceiptTextTest {

    private fun latinDoc(vararg lines: String) = ReceiptDoc(
        listOf(ReceiptDoc.Block.Line("Shop receipt"), ReceiptDoc.Block.Rule()) +
            lines.map { ReceiptDoc.Block.Line(it) } +
            listOf(ReceiptDoc.Block.Kv("Total", "1,250.00"), ReceiptDoc.Block.Cut)
    )

    @Test
    fun width_58_is_32_columns_and_80_is_48() {
        assertEquals(32, PaperWidth.MM58.cols)
        assertEquals(48, PaperWidth.MM80.cols)
        assertEquals(384, PaperWidth.MM58.dots)
        assertEquals(576, PaperWidth.MM80.dots)
    }

    @Test
    fun wrapping_splits_on_words_and_never_exceeds_the_width() {
        val text = "one two three four five six seven eight nine ten eleven twelve"
        val narrow = ReceiptText.wrap(text, 32)
        val wide = ReceiptText.wrap(text, 48)
        assertTrue(narrow.size > wide.size)
        for (line in narrow + wide) assertTrue("سطر أطول من الورقة: $line", line.length <= 48)
        assertEquals(text, narrow.joinToString(" "))
        assertEquals(text, wide.joinToString(" "))
        assertEquals(listOf("abcdefgh", "ij"), ReceiptText.wrap("abcdefghij", 8))
    }

    @Test
    fun latin_receipt_uses_the_code_page_and_ends_with_a_cut() {
        val doc = latinDoc("1234567890 abcdefghijklmnopqrstuvwxyz")
        val result = ReceiptText.render(doc, PaperWidth.MM58, copies = 1)
        assertNull(result.unsupported)
        val bytes = result.bytes
        assertEquals(0x1B, bytes[0].toInt() and 0xFF)
        assertEquals(0x40, bytes[1].toInt() and 0xFF)
        // آخر أمرين: تغذية ٤ سطور ثم قص
        val tail = bytes.copyOfRange(bytes.size - 7, bytes.size)
        assertEquals(0x1B, tail[0].toInt() and 0xFF)
        assertEquals(0x64, tail[1].toInt() and 0xFF)
        assertEquals(0x04, tail[2].toInt() and 0xFF)
        assertEquals(0x1D, tail[3].toInt() and 0xFF)
        assertEquals(0x56, tail[4].toInt() and 0xFF)
        assertTrue(String(bytes, Charsets.US_ASCII).contains("Total: 1,250.00"))
    }

    @Test
    fun arabic_receipt_is_refused_on_the_code_page() {
        val doc = ReceiptDoc(listOf(ReceiptDoc.Block.Line("فاتورة"), ReceiptDoc.Block.Cut))
        val result = ReceiptText.render(doc, PaperWidth.MM80, copies = 1)
        assertNotNull(result.unsupported)
        assertEquals(0, result.bytes.size)
    }

    /**
     * حتى لو المندوب سمح بالعربي على الكود بيدج، حرف زي «إ» مش في الصفحة — بنرجع صورة.
     * («أ» بقت مدعومة، فالاختبار بيقيس الحالة اللي لسه مش مدعومة عشان السلوك الاحتياطي يفضل محروس.)
     */
    @Test
    fun a_letter_the_page_lacks_falls_back_instead_of_crashing() {
        val doc = ReceiptDoc(listOf(ReceiptDoc.Block.Line("إجمالي"), ReceiptDoc.Block.Cut))
        val result = ReceiptText.render(doc, PaperWidth.MM80, copies = 1, arabicOk = true)
        assertNotNull(result.unsupported)
        assertEquals(0, result.bytes.size)
    }

    @Test
    fun copies_cut_once_per_copy() {
        val doc = latinDoc("hello")
        val one = ReceiptText.render(doc, PaperWidth.MM80, copies = 1).bytes
        val three = ReceiptText.render(doc, PaperWidth.MM80, copies = 3).bytes
        assertEquals(1, count(one, EscPos.cut()))
        assertEquals(3, count(three, EscPos.cut()))
    }

    private fun count(haystack: ByteArray, needle: ByteArray): Int {
        var found = 0
        var i = 0
        while (i <= haystack.size - needle.size) {
            var match = true
            for (j in needle.indices) if (haystack[i + j] != needle[j]) { match = false; break }
            if (match) { found++; i += needle.size } else i++
        }
        return found
    }
}
