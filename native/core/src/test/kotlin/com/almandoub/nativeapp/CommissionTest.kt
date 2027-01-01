package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **عمولة المندوب**: ٣ فواتير بأوضاع مختلفة (نسبة · مبلغ ثابت · الاتنين) + مرتجع،
 * والأرقام مطابقة للحساب اليدوي بالقرش.
 *
 * الأرقام هنا محسوبة بالإيد على الورق قبل ما تتكتب في الاختبار — مش مأخوذة من ناتج الكود.
 */
class CommissionTest {

    /** نسبة ٥٪ على ١٠٠٠ = ٥٠.٠٠ */
    @Test
    fun percentageOnly() {
        assertEquals(50.0, Commission.of("credit_sale", 1000.0, 5.0, 0.0), 0.001)
        assertEquals(50.0, Commission.of("cash_sale", 1000.0, 5.0, 0.0), 0.001)
    }

    /** مبلغ ثابت ١٠ لكل فاتورة — مهما كان إجماليها. */
    @Test
    fun fixedOnly() {
        assertEquals(10.0, Commission.of("credit_sale", 75.0, 0.0, 10.0), 0.001)
        assertEquals(10.0, Commission.of("cash_sale", 4200.0, 0.0, 10.0), 0.001)
    }

    /** الاتنين: ٢٫٥٪ على ٤٠٠ = ١٠ + ٥ ثابت = ١٥. */
    @Test
    fun percentageAndFixed() {
        assertEquals(15.0, Commission.of("credit_sale", 400.0, 2.5, 5.0), 0.001)
    }

    /** المرتجع بيمسح بنفس الطريقة: النسبة على قيمته والمبلغ الثابت كمان بيرجع. */
    @Test
    fun returnReversesTheSameWay() {
        assertEquals(-15.0, Commission.of("sale_return", 400.0, 2.5, 5.0), 0.001)
        assertEquals(-10.0, Commission.of("sale_return", 300.0, 0.0, 10.0), 0.001)
    }

    /** المشتريات ومرتجعها مالهاش عمولة مندوب. */
    @Test
    fun purchasesHaveNoCommission() {
        assertEquals(0.0, Commission.of("purchase", 900.0, 5.0, 10.0), 0.001)
        assertEquals(0.0, Commission.of("purchase_return", 900.0, 5.0, 10.0), 0.001)
    }

    /** من غير نسبة ولا مبلغ = صفر، مش NaN ولا كسر. */
    @Test
    fun nothingSetIsZero() {
        assertEquals(0.0, Commission.of("credit_sale", 1000.0, 0.0, 0.0), 0.001)
    }

    /**
     * **الحساب اليدوي الكامل**: مندوب ٣٪ + ٧ ثابت.
     * - فاتورة ١٠٠٠ آجل → ٣٠ + ٧ = ٣٧
     * - فاتورة ٥٠٠ نقدي → ١٥ + ٧ = ٢٢
     * - فاتورة ٢٠٠ آجل → ٦ + ٧ = ١٣
     * - مرتجع ٣٠٠ → −(٩ + ٧) = −١٦
     * الصافي: مبيعات ١٧٠٠ − ٣٠٠ = ١٤٠٠، عمولة ٣٧+٢٢+١٣−١٦ = ٥٦.
     * وبالحساب التاني: ٣٪ × ١٤٠٠ = ٤٢، والثابت ٧ × (٣ فواتير − ١ مرتجع) = ١٤ → ٥٦.
     */
    @Test
    fun threeInvoicesPlusReturnMatchTheHandCalculation() {
        val rate = 3.0
        val fixed = 7.0
        val first = Commission.of("credit_sale", 1000.0, rate, fixed)
        val second = Commission.of("cash_sale", 500.0, rate, fixed)
        val third = Commission.of("credit_sale", 200.0, rate, fixed)
        val back = Commission.of("sale_return", 300.0, rate, fixed)
        assertEquals(37.0, first, 0.001)
        assertEquals(22.0, second, 0.001)
        assertEquals(13.0, third, 0.001)
        assertEquals(-16.0, back, 0.001)
        assertEquals(56.0, Money.round2(first + second + third + back), 0.001)
        val netSales = 1000.0 + 500.0 + 200.0 - 300.0
        assertEquals(1400.0, netSales, 0.001)
        assertEquals(56.0, Money.round2(netSales * rate / 100.0 + fixed * (3 - 1)), 0.001)
    }

    /** قيمة المستند في مبيعات المندوب: البيع موجب والمرتجع سالب. */
    @Test
    fun netValueSigns() {
        assertEquals(250.0, Commission.netValue("credit_sale", 250.0), 0.001)
        assertEquals(-250.0, Commission.netValue("sale_return", 250.0), 0.001)
        assertEquals(0.0, Commission.netValue("purchase", 250.0), 0.001)
    }

    /** الكسور بتتقصّر على قرشين: ١٢٣٫٤٥ × ٢٫٥٪ = ٣٫٠٨٦٢٥ → ٣٫٠٩. */
    @Test
    fun roundsToPiasters() {
        assertEquals(3.09, Commission.of("credit_sale", 123.45, 2.5, 0.0), 0.001)
    }

    /** إشارة الإجمالي السالبة (تسوية/خصم) ما بتقلبش اتجاه العمولة: القيمة المطلقة. */
    @Test
    fun negativeTotalUsesAbsoluteValue() {
        assertEquals(10.0, Commission.of("credit_sale", -200.0, 5.0, 0.0), 0.001)
    }

    /**
     * **قاعدة الضريبة (مينا ١ يناير ٢٠٢٧): العمولة على إجمالي الأصناف قبل الضريبة.**
     * ١٠٠٠ صنف + ١٤٪ ضريبة = ١١٤٠ إجمالي · عمولة ٥٪ = ٥٠٫٠٠ (مش ٥٧٫٠٠).
     */
    @Test
    fun commissionIsOnPreTaxTotal() {
        val d = BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = null, partyName = "",
            createdAt = "2027-01-01T10:00:00Z",
            lines = listOf(BackupStore.DraftLine(productId = null, productName = "صنف", unit = "قطعة", qty = 1.0, price = 1000.0)),
            taxRate = 14.0, commissionRate = 5.0,
        )
        assertEquals(1140.0, d.total, 0.001)
        assertEquals(1000.0, d.commissionBase, 0.001)
        assertEquals(50.0, d.commission, 0.001)
    }

    /** مستند محفوظ بإجماليه وضريبته: العمولة برضه على الإجمالي ناقص الضريبة المحفوظة. */
    @Test
    fun storedTotalCommissionIsPreTaxToo() {
        val d = BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = null, partyName = "",
            createdAt = "2027-01-01T10:00:00Z",
            lines = listOf(BackupStore.DraftLine(productId = null, productName = "صنف", unit = "قطعة", qty = 1.0, price = 1000.0)),
            overrideTotal = 1140.0, overrideTax = 140.0, commissionRate = 5.0,
        )
        assertEquals(1000.0, d.commissionBase, 0.001)
        assertEquals(50.0, d.commission, 0.001)
    }
}
