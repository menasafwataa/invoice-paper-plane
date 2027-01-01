package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **الليبل لازم يتقرا بالماسح بعد الطباعة** — مش بس «اتولد نمط».
 *
 * الاختبار بيمشي على الورق نفسه: بياخد HTML اللي بيتطبع، بيستخرج عروض كل موديول من الـ`<span>`
 * بالترتيب (بار/فراغ)، بيرجّعها نمط Code 128، وبيفكّه بـ[Barcode.decode]. لو العرض أو الجدول أو
 * وزن التحقق فيه أي غلطة، الكود اللي راجع مش هو الكود اللي اتكتب — والاختبار بيفشل.
 */
class LabelScanTest {

    /** عرض كل موديول من الورقة المطبوعة، بالترتيب، وبار/فراغ من لون الخلفية. */
    private fun modulesFromPaper(html: String): String {
        val spans = Regex("<span style=\"display:inline-block;width:([0-9.]+)mm;height:100%;background:(#000|transparent)\"></span>")
            .findAll(html).toList()
        // عدد الموديولات المتتالية بنفس اللون = رقم العرض في النمط (بار ١ … بار ٤).
        val out = StringBuilder()
        var run = 0
        var black = true
        var started = false
        for (m in spans) {
            val isBlack = m.groupValues[2] == "#000"
            if (!started) {
                started = true
                black = isBlack
                run = 1
                continue
            }
            if (isBlack == black) {
                run++
            } else {
                out.append(run.toString())
                black = isBlack
                run = 1
            }
        }
        if (started) out.append(run.toString())
        return out.toString()
    }

    @Test
    fun the_printed_barcode_scans_back_to_the_same_code() {
        for (code in listOf("1234567890", "12345", "P-1001", "SKU 55/A")) {
            val html = Label.html("صنف", 12.5, code, Label.size("40x30"))
            val pattern = modulesFromPaper(html)
            assertTrue("باركود مرسوم للكود $code", pattern.isNotEmpty())
            assertEquals("الماسح بيرجّع نفس الكود", code, Barcode.decode(pattern))
        }
    }

    @Test
    fun a_long_digit_code_prints_bars_that_still_scan() {
        // ١٣ رقم على ليبل ٤٠ مم: الموديول بيرقّ، والبارات لازم تفضل مقروءة.
        val code = "2001234567890"
        val html = Label.html("صنف بكود طويل", 250.0, code, Label.size("40x30"))
        assertEquals(code, Barcode.decode(modulesFromPaper(html)))
    }

    @Test
    fun a_broken_or_wrong_pattern_does_not_scan() {
        val good = Barcode.digits("123456")
        assertNull("نمط مقطوع", Barcode.decode(good.dropLast(3)))
        // تغيير موديول واحد بيكسر وزن التحقق — يعني الباركود ما يتقراش.
        val tampered = good.substring(0, 10) + (if (good[10] == '1') "2" else "1") + good.substring(11)
        assertNull("بار معدّل", Barcode.decode(tampered))
        assertNull("مفيش نمط", Barcode.decode(""))
    }

    @Test
    fun the_label_carries_the_store_the_name_the_price_and_the_code() {
        val html = Label.sheetHtml(
            listOf(Label.Item("سكر ناعم", 34.5, "123456", 1)),
            Label.size("40x30"), roll = false, store = "بقالة النور",
        )
        assertTrue("اسم المحل", html.contains("بقالة النور"))
        assertTrue("اسم الصنف", html.contains("سكر ناعم"))
        assertTrue("السعر", html.contains("34.50"))
        assertTrue("الكود تحت البارات", html.contains("class=\"code\""))
    }

    /**
     * **قاعدة مينا**: لو الليبل صغير والسعر طويل، السعر يتقصّر للرقم والرمز ينزل سطر تحته.
     * ٢٩٠٫٠٠ ج.م على ٤٠ مم بخط ٥ مم مش داخل، فالمطلوب «٢٩٠٫٠٠» كبير و«ج.م» تحته.
     */
    @Test
    fun a_long_price_drops_the_currency_to_its_own_line_on_a_narrow_label() {
        Currency.set(null) // «ج.م»
        val shape = Label.priceShape(290.0, Label.size("40x25"))
        assertEquals("290.00", shape.number)
        assertEquals("ج.م", shape.symbolOnOwnLine)

        val html = Label.html("صنف", 290.0, "123456", Label.size("40x25"))
        assertTrue("الرمز في سطر لوحده", html.contains("<div class=\"cur\">ج.م</div>"))
        // والرقم نفسه ما اتصغّرش أكتر من اللازم — لسه ٥ مم إلا لو اضطر.
        assertTrue(shape.fontMm >= 3.2)
    }

    @Test
    fun a_short_price_stays_on_one_line_with_its_currency() {
        Currency.set(null)
        val shape = Label.priceShape(9.5, Label.size("50x25"))
        assertEquals("9.50\u00A0ج.م", shape.number)
        assertNull("الرمز جوّه السطر", shape.symbolOnOwnLine)
        val html = Label.html("صنف", 9.5, null, Label.size("50x25"))
        assertTrue(!html.contains("class=\"cur\""))
    }

    /** أكتر من صنف، وكل صنف بعدد نسخه: ورقة فيها ٣ + ٢ = ٥ ليبلات، كل واحد على صفحته. */
    @Test
    fun a_sheet_prints_every_item_with_its_copies() {
        val items = listOf(
            Label.Item("سكر", 34.5, "111", 3),
            Label.Item("زيت", 60.0, "222", 2),
        )
        val html = Label.sheetHtml(items, Label.size("40x30"), roll = true, store = "محل")
        assertEquals(5, Regex("<div class=\"label\">").findAll(html).count())
        assertEquals("٥ ليبلات = ٤ فواصل صفحات", 4, Regex("<div class=\"brk\"></div>").findAll(html).count())
        assertEquals(5, Regex("class=\"bars\"").findAll(html).count())
        assertEquals(5, Label.copies(items))
        // كل نسخة بتتقري لوحدها بنفس الكود
        val codes = Regex("<div class=\"code\">(\\d+)</div>").findAll(html).map { it.groupValues[1] }.toList()
        assertEquals(listOf("111", "111", "111", "222", "222"), codes)
    }

    /** الليبل على رول ٨٠ مم: بعرضه الحقيقي في نص الرول، ومفيش مطّ للباركود. */
    @Test
    fun the_roll_keeps_the_label_at_its_real_width() {
        val html = Label.sheetHtml(
            listOf(Label.Item("سكر", 34.5, "123456", 1)),
            Label.size("40x30"), roll = true, store = "محل",
        )
        assertTrue(html.contains("size:80.00mm 34.00mm"))
        assertTrue(html.contains("margin:2mm auto 0 auto"))
        assertTrue(html.contains("width:40.00mm;height:30.00mm"))
    }
}
