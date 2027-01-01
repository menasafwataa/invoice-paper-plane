package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **منطق التشغيلات**: الصرف بأقرب صلاحية أولًا، والبيع بيسجّل التاريخ اللي صرف منه،
 * والمرتجع بيرجّع لمكانه، والصنف اللي مالوش تاريخ ما بيتلمسش.
 */
class ExpiryBatchTest {

    private fun batch(line: String, name: String, expiry: String, qty: Double, at: String = "2026-12-01T10:00:00Z", id: String? = "p-$name") =
        Expiry.Batch(
            lineId = line,
            invoiceId = "inv-$line",
            productKey = Expiry.keyOf(id, name),
            productId = id,
            productName = name,
            unit = "قطعة",
            expiry = expiry,
            qty = qty,
            supplier = "مورد",
            createdAt = at,
        )

    private fun sale(line: String, name: String, qty: Double, at: String = "2026-12-20T10:00:00Z", ret: Boolean = false, ref: String? = null, id: String? = "p-$name") =
        Expiry.Sale(
            lineId = line,
            invoiceId = "inv-$line",
            productKey = Expiry.keyOf(id, name),
            productName = name,
            qty = qty,
            isReturn = ret,
            refInvoiceId = ref,
            createdAt = at,
        )

    private fun left(ledger: Expiry.Ledger, line: String): Double =
        ledger.batches.first { it.batch.lineId == line }.left

    @Test
    fun the_earliest_expiry_is_used_first() {
        val ledger = Expiry.allocate(
            listOf(
                batch("b1", "جبنة", "2027-02-10", 5.0, at = "2026-12-02T10:00:00Z"),
                batch("b2", "جبنة", "2027-01-10", 5.0, at = "2026-12-01T10:00:00Z"),
            ),
            listOf(sale("s1", "جبنة", 3.0)),
        )
        // الأقرب انتهاءً (يناير) هو اللي اتصرف منه، مش الأقدم شرا.
        assertEquals(2.0, left(ledger, "b2"), 0.001)
        assertEquals(5.0, left(ledger, "b1"), 0.001)
        val use = ledger.usesFor("inv-s1").single()
        assertEquals("2027-01-10", use.expiry)
        assertEquals(3.0, use.qty, 0.001)
    }

    @Test
    fun a_sale_bigger_than_one_batch_takes_from_the_next_and_records_both() {
        val ledger = Expiry.allocate(
            listOf(
                batch("b1", "جبنة", "2027-01-10", 5.0),
                batch("b2", "جبنة", "2027-02-10", 5.0),
            ),
            listOf(sale("s1", "جبنة", 7.0)),
        )
        assertEquals(0.0, left(ledger, "b1"), 0.001)
        assertEquals(3.0, left(ledger, "b2"), 0.001)
        val uses = ledger.usesFor("inv-s1")
        assertEquals(2, uses.size)
        assertEquals(listOf("2027-01-10", "2027-02-10"), uses.map { it.expiry })
        assertEquals(7.0, uses.sumOf { it.qty }, 0.001)
    }

    @Test
    fun selling_more_than_the_batches_is_normal_and_the_rest_is_counted() {
        val ledger = Expiry.allocate(
            listOf(batch("b1", "جبنة", "2027-01-10", 5.0)),
            listOf(sale("s1", "جبنة", 8.0)),
        )
        assertEquals(0.0, left(ledger, "b1"), 0.001)
        assertEquals(3.0, ledger.withoutBatch, 0.001)
    }

    @Test
    fun selling_an_item_that_has_no_purchase_at_all_is_not_an_error() {
        val ledger = Expiry.allocate(emptyList(), listOf(sale("s1", "شيبسي", 4.0)))
        assertEquals(0, ledger.batches.size)
        assertEquals(0, ledger.uses.size)
        assertEquals(0.0, ledger.withoutBatch, 0.001)
    }

    @Test
    fun a_return_goes_back_to_the_batch_the_invoice_used() {
        val ledger = Expiry.allocate(
            listOf(
                batch("b1", "جبنة", "2027-01-10", 5.0),
                batch("b2", "جبنة", "2027-02-10", 5.0),
            ),
            listOf(
                sale("s1", "جبنة", 7.0),
                sale("r1", "جبنة", 2.0, at = "2026-12-21T10:00:00Z", ret = true, ref = "inv-s1"),
            ),
        )
        // ٧ اتصرفوا: ٥ من يناير و٢ من فبراير. رجّع ٢ ⇒ يرجعوا لآخر حاجة اتصرفت (فبراير).
        assertEquals(0.0, left(ledger, "b1"), 0.001)
        assertEquals(5.0, left(ledger, "b2"), 0.001)
        val back = ledger.usesFor("inv-r1").single()
        assertEquals("2027-02-10", back.expiry)
        assertEquals(-2.0, back.qty, 0.001)
    }

    @Test
    fun a_return_without_an_original_invoice_goes_back_to_the_earliest_batch() {
        val ledger = Expiry.allocate(
            listOf(batch("b1", "جبنة", "2027-01-10", 5.0)),
            listOf(
                sale("s1", "جبنة", 3.0),
                sale("r1", "جبنة", 1.0, at = "2026-12-21T10:00:00Z", ret = true),
            ),
        )
        assertEquals(3.0, left(ledger, "b1"), 0.001)
    }

    @Test
    fun an_item_without_an_expiry_date_is_not_touched_at_all() {
        val ledger = Expiry.allocate(
            listOf(batch("b1", "جبنة", "2027-01-10", 5.0)),
            listOf(sale("s1", "لبن", 4.0), sale("s2", "جبنة", 1.0)),
        )
        assertEquals(0, ledger.usesFor("inv-s1").size)
        assertEquals(4.0, left(ledger, "b1"), 0.001)
    }

    @Test
    fun editing_a_purchase_expiry_moves_the_consumption_with_it() {
        val sales = listOf(sale("s1", "جبنة", 3.0))
        val before = Expiry.allocate(
            listOf(batch("b1", "جبنة", "2027-01-10", 5.0), batch("b2", "جبنة", "2027-02-10", 5.0)),
            sales,
        )
        assertEquals("2027-01-10", before.usesFor("inv-s1").single().expiry)

        // المستخدم عدّل تاريخ التشغيلة الأولى في فاتورة الشرا ⇒ الحساب بيتعمل تاني من المستندات.
        val after = Expiry.allocate(
            listOf(batch("b1", "جبنة", "2027-03-10", 5.0), batch("b2", "جبنة", "2027-02-10", 5.0)),
            sales,
        )
        assertEquals("2027-02-10", after.usesFor("inv-s1").single().expiry)
        assertEquals(5.0, left(after, "b1"), 0.001)
    }

    @Test
    fun deleting_a_purchase_line_takes_its_batch_out_and_leaves_the_sale_unallocated() {
        val sales = listOf(sale("s1", "جبنة", 3.0))
        val after = Expiry.allocate(emptyList(), sales)
        assertEquals(0, after.uses.size)
        assertEquals(0, after.batches.size)
    }

    @Test
    fun the_order_the_rows_arrive_in_does_not_change_the_result() {
        val batches = listOf(
            batch("b1", "جبنة", "2027-01-10", 5.0),
            batch("b2", "جبنة", "2027-02-10", 5.0),
            batch("b3", "لبن", "2027-01-05", 2.0),
        )
        val sales = listOf(
            sale("s2", "جبنة", 2.0, at = "2026-12-21T10:00:00Z"),
            sale("s1", "جبنة", 4.0, at = "2026-12-20T10:00:00Z"),
            sale("s3", "لبن", 1.0, at = "2026-12-22T10:00:00Z"),
        )
        val a = Expiry.allocate(batches, sales)
        val b = Expiry.allocate(batches.reversed(), sales.reversed())
        assertEquals(a.batches.map { it.left }, b.batches.map { it.left })
        assertEquals(a.uses.map { it.expiry }, b.uses.map { it.expiry })
        // والبيع الأقدم هو اللي بيصرف الأول
        assertEquals("2027-01-10", a.usesFor("inv-s1").single().expiry)
        // والتاني خلّص اللي فاضل من يناير وبعدين خد من فبراير
        assertEquals("2027-01-10", a.usesFor("inv-s2").first().expiry)
        assertEquals(2, a.usesFor("inv-s2").size)
    }

    @Test
    fun the_next_expiry_is_the_earliest_one_that_still_has_stock() {
        val ledger = Expiry.allocate(
            listOf(batch("b1", "جبنة", "2027-01-10", 2.0), batch("b2", "جبنة", "2027-02-10", 5.0)),
            listOf(sale("s1", "جبنة", 2.0)),
        )
        // الأولى خلصت ⇒ اللي بعدها
        assertEquals("2027-02-10", ledger.nextExpiry("p-جبنة", "جبنة"))
        assertTrue(ledger.nextExpiry("p-لبن", "لبن") == null)
    }

    @Test
    fun lines_without_a_product_id_are_matched_by_name() {
        val ledger = Expiry.allocate(
            listOf(batch("b1", "جبنة", "2027-01-10", 5.0, id = null)),
            listOf(sale("s1", "جبنة", 2.0, id = null)),
        )
        assertEquals(3.0, left(ledger, "b1"), 0.001)
    }
}
