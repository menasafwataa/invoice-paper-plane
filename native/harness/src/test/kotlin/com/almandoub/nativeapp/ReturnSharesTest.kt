package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **نصيب المرتجع من خصم الأصل وضريبته** — الأرقام اللي العيب بيظهر فيها.
 *
 * المرجع: `src/routes/_authenticated/new-invoice.tsx:1262-1302` و`src/lib/tax.ts` (`returnTaxShare`)
 * و`src/lib/return-tax-cumulative.test.ts` في البرنامج الحالي.
 */
class ReturnSharesTest {

    private fun eq(expected: Double, actual: Double, label: String = "") =
        assertEquals(label, expected, actual, 0.0001)

    @Test
    fun `مرتجع كامل بياخد خصم الأصل كامل`() {
        eq(100.0, ReturnShares.discountShare(origDiscount = 100.0, origSubtotal = 1000.0, returnSubtotal = 1000.0))
    }

    @Test
    fun `مرتجع نصي بياخد نصيبه من الخصم بالظبط`() {
        eq(50.0, ReturnShares.discountShare(100.0, 1000.0, 500.0))
        eq(25.0, ReturnShares.discountShare(100.0, 1000.0, 250.0))
    }

    @Test
    fun `الخصم ما يعديش قيمة المرتجع`() {
        // خصم ١٠٠ على أصل ١٠٠، ومرتجع ٥٠: النصيب ٥٠ مش ١٠٠.
        eq(50.0, ReturnShares.discountShare(100.0, 100.0, 50.0))
        // مرتجع أكبر من الأصل (بيحصل في بيانات قديمة): السقف قيمة المرتجع نفسها.
        eq(500.0, ReturnShares.discountShare(100.0, 100.0, 500.0))
    }

    @Test
    fun `أصل بلا خصم أو بلا بنود مالوش نصيب`() {
        eq(0.0, ReturnShares.discountShare(0.0, 1000.0, 500.0))
        eq(0.0, ReturnShares.discountShare(100.0, 0.0, 500.0))
        eq(0.0, ReturnShares.discountShare(100.0, 1000.0, 0.0))
    }

    @Test
    fun `ضريبة الأصل بتتوزع على المرتجعات بالقرش من غير فرق`() {
        // أصل: ٣ وحدات × ١٠٠ = ٣٠٠، ضريبة ٣٧٫٨١. تلات مرتجعات وحدة وحدة.
        val orig = 300.0
        val origTax = 37.81
        val first = ReturnShares.taxShare(origTax, orig, 100.0, 0.0, 0.0)
        val second = ReturnShares.taxShare(origTax, orig, 100.0, 100.0, first)
        val third = ReturnShares.taxShare(origTax, orig, 100.0, 200.0, first + second)
        eq(12.60, first, "أول مرتجع")
        eq(12.61, second, "تاني مرتجع")
        eq(12.60, third, "تالت مرتجع")
        // **المجموع = ضريبة الأصل بالقرش** — ده اللي العيب كان بيضيعه.
        eq(37.81, Money.round2(first + second + third), "المجموع")
    }

    @Test
    fun `مرتجع واحد كامل بياخد الضريبة كلها`() {
        eq(37.81, ReturnShares.taxShare(37.81, 300.0, 300.0, 0.0, 0.0))
    }

    @Test
    fun `أصل بلا ضريبة أو مرتجع بلا بنود مالوش ضريبة`() {
        eq(0.0, ReturnShares.taxShare(0.0, 300.0, 100.0))
        eq(0.0, ReturnShares.taxShare(37.81, 300.0, 0.0))
    }

    @Test
    fun `مرتجع اتسجل بضريبة أكتر من نصيبه ما ياخدش زيادة`() {
        // اتسجل قبله ١٠٠ بنود بضريبة ٣٠، ونصيبه التراكمي عند ٢٠٠ بنود ٢٥٫٢١: مفيش زيادة،
        // والباقي بيتسوّى في المرتجع اللي بعده.
        eq(0.0, ReturnShares.taxShare(37.81, 300.0, 100.0, 100.0, 30.0))
    }

    @Test
    fun `سطر الضريبة بيتعرف من اسمه`() {
        assertTrue(ReturnShares.isTaxLine("ضريبة 14%"))
        assertTrue(ReturnShares.isTaxLine("ضريبة القيمة المضافة"))
        assertTrue(ReturnShares.isTaxLine("VAT 14"))
        assertFalse(ReturnShares.isTaxLine("نقل"))
        assertFalse(ReturnShares.isTaxLine(""))
        assertFalse(ReturnShares.isTaxLine(null))
    }

    @Test
    fun `إضافة الأصل بتتوزع بنسبة قيمة المرتجع`() {
        // أصل ١٠٠٠ وعليه «نقل ٥٠»، ومرتجع ٥٠٠: نصيبه ٢٥ مش ٥٠.
        val lines = ReturnShares.extrasLines(
            lines = listOf("نقل" to 50.0),
            origSubtotal = 1000.0,
            returnSubtotal = 500.0,
        )
        assertEquals(1, lines.size)
        assertEquals("نقل", lines[0].first)
        eq(25.0, lines[0].second)
    }

    @Test
    fun `أسماء سطور الإضافة بتفضل ومجموعها = النصيب`() {
        val lines = ReturnShares.extrasLines(
            lines = listOf("نقل" to 30.0, "تحميل" to 20.0),
            origSubtotal = 1000.0,
            returnSubtotal = 250.0,
        )
        // النصيب = ٥٠ × ٢٥٠ ÷ ١٠٠٠ = ١٢٫٥٠، ومتوزع ٧٫٥٠ + ٥٫٠٠.
        eq(12.50, Money.round2(lines.sumOf { it.second }), "المجموع")
        eq(7.50, lines.first { it.first == "نقل" }.second, "نقل")
        eq(5.00, lines.first { it.first == "تحميل" }.second, "تحميل")
    }

    @Test
    fun `إضافة الأصل بتتوزع تراكمي على المرتجعات`() {
        // أصل ٣٠٠ وعليه إضافة ٥٠، وتلات مرتجعات وحدة وحدة: المجموع لازم يساوي ٥٠ بالقرش.
        val orig = 300.0
        val extra = 50.0
        val first = ReturnShares.cumulativeShare(extra, orig, 100.0, 0.0, 0.0)
        val second = ReturnShares.cumulativeShare(extra, orig, 100.0, 100.0, first)
        val third = ReturnShares.cumulativeShare(extra, orig, 100.0, 200.0, first + second)
        eq(16.67, first, "أول مرتجع")
        eq(16.66, second, "تاني مرتجع")
        eq(16.67, third, "تالت مرتجع")
        eq(50.0, Money.round2(first + second + third), "المجموع")
    }

    @Test
    fun `أصل بلا إضافات أو مرتجع بلا بنود مالوش نصيب إضافة`() {
        assertTrue(ReturnShares.extrasLines(emptyList(), 1000.0, 500.0).isEmpty())
        assertTrue(ReturnShares.extrasLines(listOf("نقل" to 50.0), 1000.0, 0.0).isEmpty())
        assertTrue(ReturnShares.extrasLines(listOf("نقل" to 0.0), 1000.0, 500.0).isEmpty())
    }
}
