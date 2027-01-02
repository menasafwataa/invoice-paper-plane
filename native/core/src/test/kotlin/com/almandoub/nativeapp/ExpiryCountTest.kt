package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **مرتجع الشراء والجرد بينقصوا التشغيلة** (٢ يناير ٢٠٢٧ · عيب ٣٤ · ob-113).
 *
 * قبل كده `Expiry.load` كانت بتقرا بنود البيع بس، فالبضاعة اللي رجعت للمورد فضلت محسوبة،
 * والجرد ما كانش بيلمس التشغيلات خالص — فالتقرير كان بيقول «فاضل ٥٠» وفاضل ١٢.
 *
 * القاعدة (قرار الوالد): الجرد **أساس جديد** مش فرق. المعدود أقل ⇒ اقتطاع من الأقدم انتهاءً،
 * والمعدود أكبر ⇒ الزيادة على الأحدث انتهاءً.
 */
class ExpiryCountTest {

    private fun batch(line: String, expiry: String, qty: Double, name: String = "صنف") = Expiry.Batch(
        lineId = line,
        invoiceId = "inv-$line",
        productKey = Expiry.keyOf("p-$name", name),
        productId = "p-$name",
        productName = name,
        unit = "قطعة",
        expiry = expiry,
        qty = qty,
        supplier = "مورد",
        createdAt = "2026-12-01T10:00:00Z",
    )

    private fun sale(line: String, qty: Double, at: String, prefer: String? = null, name: String = "صنف") = Expiry.Sale(
        lineId = line,
        invoiceId = "inv-$line",
        productKey = Expiry.keyOf("p-$name", name),
        productName = name,
        qty = qty,
        isReturn = false,
        refInvoiceId = prefer,
        createdAt = at,
        preferInvoiceId = prefer,
    )

    private fun total(ledger: Expiry.Ledger): Double = Money.round2(ledger.batches.sumOf { it.left })

    /** السيناريو اللي طلبه الوالد بالحرف: ٥٠ · بيع ١٠ · مرتجع شراء ٥ ⇒ ٣٥ · جرد ٣٢ ⇒ ٣٢. */
    @Test
    fun shipment_sale_purchase_return_and_count_end_at_thirty_two() {
        val batches = listOf(batch("b1", "2027-03-01", 50.0))
        val sales = listOf(
            sale("s1", 10.0, "2026-12-10T10:00:00Z"),
            sale("r1", 5.0, "2026-12-15T10:00:00Z", prefer = "inv-b1"),
        )
        val afterDocs = Expiry.allocate(batches, sales)
        assertEquals("بعد البيع ومرتجع الشراء", 35.0, total(afterDocs), 0.001)

        val ledger = Expiry.reconcile(afterDocs, listOf(Expiry.CountBaseline("id:p-صنف", 32.0, "2026-12-28")))
        assertEquals("بعد الجرد", 32.0, total(ledger), 0.001)
        assertEquals("التشغيلة اتعدّلت بالجرد", "2026-12-28", ledger.batches.first().countAt)
    }

    /** الحالة العكسية: المعدود أكبر من اللي في الدفاتر ⇒ الزيادة على الأحدث انتهاءً. */
    @Test
    fun a_bigger_count_is_added_to_the_newest_expiry() {
        val batches = listOf(
            batch("b-old", "2027-02-01", 20.0),
            batch("b-new", "2027-06-01", 20.0),
        )
        val sales = listOf(sale("s1", 10.0, "2026-12-10T10:00:00Z"))
        val afterDocs = Expiry.allocate(batches, sales)
        assertEquals("قبل الجرد", 30.0, total(afterDocs), 0.001)

        val ledger = Expiry.reconcile(afterDocs, listOf(Expiry.CountBaseline("id:p-صنف", 44.0, "2026-12-28")))
        assertEquals("بعد الجرد", 44.0, total(ledger), 0.001)
        // الزيادة كلها على الأحدث انتهاءً — مش على اللي قرب يخلص.
        assertEquals("الأحدث انتهاءً", 34.0, ledger.batches.first { it.batch.lineId == "b-new" }.left, 0.001)
        assertEquals("الأقدم انتهاءً ما اتغيّرش", 10.0, ledger.batches.first { it.batch.lineId == "b-old" }.left, 0.001)
    }

    /** المعدود أقل ⇒ الاقتطاع من الأقدم انتهاءً الأول. */
    @Test
    fun a_smaller_count_is_taken_from_the_earliest_expiry_first() {
        val batches = listOf(
            batch("b-old", "2027-02-01", 20.0),
            batch("b-new", "2027-06-01", 20.0),
        )
        val ledger = Expiry.reconcile(Expiry.allocate(batches, emptyList()), listOf(Expiry.CountBaseline("id:p-صنف", 30.0, "2026-12-28")))
        assertEquals("الإجمالي بعد الجرد", 30.0, total(ledger), 0.001)
        // الفرق ١٠ كله اتقتطع من الأقدم (كان ٢٠ ⇒ بقى ١٠)، والأحدث ما اتلمسش.
        assertEquals("اتقتطع من الأقدم", 10.0, ledger.batches.first { it.batch.lineId == "b-old" }.left, 0.001)
        assertEquals("الأحدث زي ما هو", 20.0, ledger.batches.first { it.batch.lineId == "b-new" }.left, 0.001)
    }

    /** مرتجع الشراء بيرجّع من نفس فاتورة الشرا الأول، والباقي FEFO. */
    @Test
    fun a_purchase_return_comes_out_of_its_own_invoice_first() {
        val batches = listOf(
            batch("b1", "2027-02-01", 10.0),
            batch("b2", "2027-06-01", 10.0),
        )
        val ledger = Expiry.allocate(batches, listOf(sale("r1", 12.0, "2026-12-15T10:00:00Z", prefer = "inv-b2")))
        assertEquals("الأول من فاتورته", 0.0, ledger.batches.first { it.batch.lineId == "b2" }.left, 0.001)
        assertEquals("والباقي FEFO", 8.0, ledger.batches.first { it.batch.lineId == "b1" }.left, 0.001)
    }

    /** صفوف جرد ناقصة البيانات بتتعدّ وما بتتخمّنش. */
    @Test
    fun counts_without_data_are_counted_not_guessed() {
        val ledger = Expiry.reconcile(
            Expiry.allocate(listOf(batch("b1", "2027-02-01", 10.0)), emptyList()),
            emptyList(),
            missing = 3,
        )
        assertEquals("العدد اتسجل", 3, ledger.countsMissingData)
        assertEquals("الكمية ما اتغيّرتش", 10.0, total(ledger), 0.001)
        assertTrue(ledger.batches.all { it.countAt == null })
    }

    /**
     * **عيب ٤١**: الجرد أساس **لحظة العدّ** مش أساس النهاردة.
     * جرد ١٠٠ يوم ١ يناير · بيع ٢٠ يوم ١ فبراير ⇒ التقرير ٨٠ مش ١٠٠ — نفس رقم كارت الصنف.
     */
    @Test
    fun a_sale_after_the_count_still_leaves_the_report() {
        val batches = listOf(batch("b1", "2027-06-01", 100.0))
        val sales = listOf(sale("s1", 20.0, "2027-02-01T10:00:00Z"))
        val afterDocs = Expiry.allocate(batches, sales)
        assertEquals("بعد البيع", 80.0, total(afterDocs), 0.001)
        // الجرد اتعمل يوم ١ يناير بالمعدود ١٠٠، والبيع اللي بعده بـ٢٠.
        val ledger = Expiry.reconcile(
            afterDocs,
            listOf(Expiry.CountBaseline("id:p-صنف", 100.0, "2027-01-01", afterNet = 20.0)),
        )
        assertEquals("التقرير لازم يقول ٨٠", 80.0, total(ledger), 0.001)
    }

    /** والبيع اللي **قبل** الجرد اتحسب في العدّ خلاص — ما يتخصمش مرتين. */
    @Test
    fun a_sale_before_the_count_is_not_subtracted_twice() {
        val batches = listOf(batch("b1", "2027-06-01", 100.0))
        val sales = listOf(sale("s1", 20.0, "2026-12-20T10:00:00Z"))
        val afterDocs = Expiry.allocate(batches, sales)
        assertEquals("قبل الجرد", 80.0, total(afterDocs), 0.001)
        val ledger = Expiry.reconcile(
            afterDocs,
            listOf(Expiry.CountBaseline("id:p-صنف", 100.0, "2027-01-01", afterNet = 0.0)),
        )
        assertEquals("الجرد بيصفّر الأساس على ١٠٠", 100.0, total(ledger), 0.001)
    }
}
