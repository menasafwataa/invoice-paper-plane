package com.almandoub.nativeapp

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **الليبل**: المقاس بيتكتب في الورقة نفسها، والبارات بعدد الباركود الحقيقي،
 * والكود اللي مش مدعوم بيتطبع كنص بدل باركود غلط.
 */
class LabelTest {

    @Test
    fun the_sheet_carries_the_chosen_size_in_millimetres() {
        val html = Label.html("سكر", 34.5, "123456", Label.size("40x30"))
        assertTrue("مقاس الورقة مكتوب", html.contains("@page{size:40.00mm 30.00mm;margin:0}"))
        assertTrue("اسم الصنف على الليبل", html.contains("سكر"))
        assertTrue("السعر بخانتين", html.contains("34.50"))
    }

    @Test
    fun the_bars_match_the_real_barcode_pattern() {
        val code = "1234567890"
        val html = Label.html("زيت", 60.0, code, Label.size("50x25"))
        val expected = Barcode.bars(Barcode.digits(code)).size
        val drawn = Regex("<span style=\"display:inline-block").findAll(html).count()
        assertEquals("كل موديول له بار أو فراغ", expected, drawn)
        assertTrue("مقاس الورقة ٥٠×٢٥", html.contains("size:50.00mm 25.00mm"))
    }

    @Test
    fun a_code_that_cannot_be_encoded_prints_as_text_without_a_fake_barcode() {
        val html = Label.html("صنف", 10.0, "شكر", Label.size("40x30"))
        assertEquals("مفيش بارات مخترعة", 0, Regex("<span style=\"display:inline-block").findAll(html).count())
        assertTrue("الكود مكتوب كنص", html.contains("شكر"))
    }

    @Test
    fun no_code_means_no_barcode_section_at_all() {
        val html = Label.html("صنف من غير كود", 7.25, null, Label.size("40x25"))
        assertTrue(!html.contains("class=\"bars\""))
        assertTrue("السعر موجود", html.contains("7.25"))
    }

    /** بيطلّع الورقتين كملفات HTML عشان تترند وتتشاف بعين — الورقة مش أرقام في تست. */
    @Test
    fun writes_both_papers_for_visual_check() {
        val page = Label.html("سكر ناعم ١ كيلو", 34.5, "1234567890", Label.size("40x30"))
        RealData.require("/downloads/label-40x30.html").writeText(page)
        val roll = Label.html("سكر ناعم ١ كيلو", 34.5, "1234567890", Label.size("40x30"), roll = true)
        RealData.require("/downloads/label-roll80.html").writeText(roll)
        assertTrue("الرول ٨٠ مم", roll.contains("size:80.00mm 34.00mm"))
        assertTrue("الليبل في نص الرول", roll.contains("margin:2mm auto 0 auto"))
        assertTrue("نفس عرض الباركود في الحالتين", Regex("<span style=\"display:inline-block").findAll(roll).count() ==
            Regex("<span style=\"display:inline-block").findAll(page).count())
    }
}
