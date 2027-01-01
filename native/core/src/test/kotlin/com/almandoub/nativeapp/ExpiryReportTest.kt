package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * **أرقام تقرير الصلاحيات**: حدود الشرائح (النهاردة · ٣٠ · ٦٠ · ٩٠)، والكمية اللي لسه،
 * والترتيب بالأقرب انتهاءً، واللي خلص ما بيظهرش.
 */
class ExpiryReportTest {

    private val today = "2027-01-01"

    private fun batch(line: String, name: String, expiry: String, qty: Double) = Expiry.Batch(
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

    private fun sale(line: String, name: String, qty: Double, at: String = "2026-12-20T10:00:00Z") = Expiry.Sale(
        lineId = line,
        invoiceId = "inv-$line",
        productKey = Expiry.keyOf("p-$name", name),
        productName = name,
        qty = qty,
        isReturn = false,
        refInvoiceId = null,
        createdAt = at,
    )

    @Test
    fun the_day_math_is_calendar_days_not_hours() {
        assertEquals(0, Expiry.daysBetween("2026-12-31", "2026-12-31"))
        assertEquals(1, Expiry.daysBetween("2026-12-31", "2027-01-01"))
        assertEquals(-2, Expiry.daysBetween("2026-12-31", "2026-12-29"))
        assertEquals(31, Expiry.daysBetween("2026-12-01", "2027-01-01"))
        // تاريخ مكسور ما يوقّعش الشاشة: بيرجع صفر
        assertEquals(0, Expiry.daysBetween("مش تاريخ", "2027-01-01"))
    }

    @Test
    fun the_words_are_the_same_as_the_current_program() {
        assertEquals("بينتهي النهاردة", Expiry.label(0))
        assertEquals("بينتهي بكرة", Expiry.label(1))
        assertEquals("فاضل 12 يوم", Expiry.label(12))
        assertEquals("انتهى من 3 يوم", Expiry.label(-3))
    }

    @Test
    fun every_bucket_boundary_lands_in_the_right_place() {
        val ledger = Expiry.allocate(
            listOf(
                batch("b1", "منتهي", "2026-12-27", 2.0),   // −5
                batch("b2", "النهاردة", "2027-01-01", 3.0), // 0
                batch("b3", "ثلاثين", "2027-01-31", 4.0),   // 30
                batch("b4", "واحد٣١", "2027-02-01", 5.0),   // 31
                batch("b5", "ستين", "2027-03-02", 6.0),     // 60
                batch("b6", "واحد٦١", "2027-03-03", 7.0),   // 61
                batch("b7", "تسعين", "2027-04-01", 8.0),    // 90
                batch("b8", "برّه", "2027-04-02", 9.0),     // 91 — برّه التقرير
            ),
            emptyList(),
        )
        val report = Expiry.report(ledger, today)

        assertEquals(listOf("expired", "d30", "d60", "d90"), report.buckets.map { it.key })
        assertEquals(listOf("منتهي"), report.buckets[0].rows.map { it.productName })
        assertEquals(listOf("النهاردة", "ثلاثين"), report.buckets[1].rows.map { it.productName })
        assertEquals(listOf("واحد٣١", "ستين"), report.buckets[2].rows.map { it.productName })
        assertEquals(listOf("واحد٦١", "تسعين"), report.buckets[3].rows.map { it.productName })
        // اللي بعد ٩٠ يوم مش في التقرير خالص
        assertEquals(7, report.count)

        assertEquals(2.0, report.buckets[0].qty, 0.001)
        assertEquals(7.0, report.buckets[1].qty, 0.001)
        assertEquals(11.0, report.buckets[2].qty, 0.001)
        assertEquals(15.0, report.buckets[3].qty, 0.001)
        assertEquals(6, report.buckets[1].count + report.buckets[2].count + report.buckets[3].count)
    }

    @Test
    fun rows_are_sorted_by_the_nearest_expiry() {
        val ledger = Expiry.allocate(
            listOf(
                batch("b1", "ب", "2027-02-01", 1.0),
                batch("b2", "أ", "2027-01-05", 1.0),
                batch("b3", "ج", "2026-12-20", 1.0),
            ),
            emptyList(),
        )
        val report = Expiry.report(ledger, today)
        assertEquals(listOf("ج", "أ", "ب"), report.rows.map { it.productName })
        assertEquals(listOf(-12, 4, 31), report.rows.map { it.daysLeft })
    }

    @Test
    fun the_quantity_shown_is_what_is_left_after_the_sales() {
        val ledger = Expiry.allocate(
            listOf(batch("b1", "جبنة", "2027-01-20", 10.0)),
            listOf(sale("s1", "جبنة", 4.0)),
        )
        val row = Expiry.report(ledger, today).rows.single()
        assertEquals(6.0, row.left, 0.001)
        assertEquals(19, row.daysLeft)
        assertEquals("2027-01-20", row.expiry)
        assertEquals("مورد", row.supplier)
        assertEquals("inv-b1", row.purchaseInvoiceId)
    }

    @Test
    fun a_batch_that_was_sold_out_does_not_show_up() {
        val ledger = Expiry.allocate(
            listOf(batch("b1", "جبنة", "2027-01-20", 10.0)),
            listOf(sale("s1", "جبنة", 10.0)),
        )
        val report = Expiry.report(ledger, today)
        assertEquals(0, report.count)
        assertEquals(0.0, report.buckets.sumOf { it.qty }, 0.001)
    }

    @Test
    fun an_empty_ledger_gives_an_empty_report_with_the_four_buckets() {
        val report = Expiry.report(Expiry.allocate(emptyList(), emptyList()), today)
        assertEquals(4, report.buckets.size)
        assertEquals(0, report.count)
        assertEquals(0.0, report.buckets.sumOf { it.qty }, 0.001)
    }

    @Test
    fun the_report_can_ask_for_a_single_window_like_the_old_alert() {
        val ledger = Expiry.allocate(
            listOf(
                batch("b1", "منتهي", "2026-12-27", 2.0),
                batch("b2", "قريب", "2027-01-20", 3.0),
                batch("b3", "بعيد", "2027-02-20", 4.0),
            ),
            emptyList(),
        )
        val report = Expiry.report(ledger, today, listOf(30))
        assertEquals(2, report.count)
        assertEquals(listOf("منتهي", "قريب"), report.rows.map { it.productName })
        assertEquals("فاضل 30 يوم", report.buckets[1].label)
    }
}
