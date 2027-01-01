package com.almandoub.nativeapp

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.sql.Connection
import java.sql.DriverManager

/**
 * **من المستند للقاعدة**: بند شرا بتاريخ بيتحفظ، والبيع بيصرف منه، وتعديل التاريخ أو حذف الفاتورة
 * بيظبط التقرير لوحده — كله على قاعدة SQLite حقيقية بنفس كود التليفون.
 */
class ExpirySqlTest {

    private lateinit var conn: Connection
    private lateinit var sql: TestSql
    private lateinit var store: BackupStore

    private val today = "2027-01-01"

    @Before
    fun setUp() {
        Class.forName("org.sqlite.JDBC")
        conn = DriverManager.getConnection("jdbc:sqlite::memory:")
        sql = TestSql(conn)
        store = BackupStore(sql)
        store.createSchema()
        store.markSchemaReady()
    }

    @After
    fun tearDown() {
        conn.close()
    }

    private fun purchase(expiry: String?, qty: Double = 10.0, at: String = "2026-12-01T10:00:00Z"): String =
        store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "purchase",
                partyId = null,
                partyName = "مورد",
                createdAt = at,
                lines = listOf(
                    BackupStore.DraftLine(
                        productId = "p1",
                        productName = "جبنة",
                        unit = "قطعة",
                        qty = qty,
                        price = 20.0,
                        expiry = expiry,
                    ),
                ),
            ),
        )

    private fun sale(qty: Double, at: String = "2026-12-20T10:00:00Z"): String =
        store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale",
                partyId = null,
                partyName = "عميل",
                createdAt = at,
                lines = listOf(
                    BackupStore.DraftLine(productId = "p1", productName = "جبنة", unit = "قطعة", qty = qty, price = 30.0),
                ),
            ),
        )

    private fun report(days: List<Int> = Expiry.DEFAULT_BUCKETS) =
        Expiry.reportFrom(sql, today, days)

    @Test
    fun a_purchase_with_a_date_is_stored_and_shows_up_with_what_is_left() {
        val pid = purchase("2027-01-20")
        // التاريخ اتحفظ على البند في المستند نفسه
        val line = store.invoiceDetail(pid)!!.lines.single()
        assertEquals("2027-01-20", line.expiry)

        sale(4.0)
        val rows = report().rows
        assertEquals(1, rows.size)
        assertEquals("جبنة", rows[0].productName)
        assertEquals(6.0, rows[0].left, 0.001)
        assertEquals(19, rows[0].daysLeft)
        assertEquals("مورد", rows[0].supplier)
    }

    @Test
    fun a_purchase_without_a_date_never_appears() {
        val pid = purchase(null)
        assertEquals(null, store.invoiceDetail(pid)!!.lines.single().expiry)
        sale(2.0)
        assertEquals(0, report().count)
        assertEquals(0, store.expiringLines(90, today).size)
    }

    @Test
    fun editing_the_date_moves_the_row_and_the_bucket() {
        val pid = purchase("2027-01-20")
        assertEquals(19, report().rows.single().daysLeft)

        store.updateInvoice(
            pid,
            BackupStore.InvoiceDraft(
                type = "purchase",
                partyId = null,
                partyName = "مورد",
                createdAt = "2026-12-01T10:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(
                        productId = "p1", productName = "جبنة", unit = "قطعة",
                        qty = 10.0, price = 20.0, expiry = "2027-03-15",
                    ),
                ),
            ),
        )
        val rows = report().rows
        assertEquals(1, rows.size)
        assertEquals("2027-03-15", rows[0].expiry)
        assertEquals(73, rows[0].daysLeft)
        // ٧٣ يوم ⇒ برّه تقرير ٩٠؟ لأ، جواه، لكن في شريحة الـ٩٠
        assertEquals("d90", report().buckets.last { it.rows.isNotEmpty() }.key)
    }

    @Test
    fun removing_the_date_takes_the_item_out_of_the_report() {
        val pid = purchase("2027-01-20")
        assertEquals(1, report().count)
        store.updateInvoice(
            pid,
            BackupStore.InvoiceDraft(
                type = "purchase",
                partyId = null,
                partyName = "مورد",
                createdAt = "2026-12-01T10:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(productId = "p1", productName = "جبنة", unit = "قطعة", qty = 10.0, price = 20.0),
                ),
            ),
        )
        assertEquals(0, report().count)
        assertTrue(store.expiringLines(90, today).isEmpty())
    }

    @Test
    fun deleting_the_purchase_invoice_removes_its_batch() {
        val pid = purchase("2027-01-20")
        sale(3.0)
        assertEquals(1, report().count)
        store.deleteInvoice(pid)
        assertEquals(0, report().count)
    }

    @Test
    fun a_sale_that_came_before_the_purchase_is_still_ordered_by_its_own_date() {
        // البيع اتسجل قبل الشرا (نفس المستخدم بيسجّل بأثر رجعي) — الترتيب بالتاريخ مش بترتيب الإدخال.
        sale(4.0, at = "2026-12-20T10:00:00Z")
        purchase("2027-01-20", at = "2026-12-01T10:00:00Z")
        val rows = report().rows
        assertEquals(1, rows.size)
        assertEquals(6.0, rows[0].left, 0.001)
    }

    @Test
    fun two_purchases_take_the_earliest_expiry_first_from_the_database() {
        purchase("2027-02-10", qty = 5.0, at = "2026-12-02T10:00:00Z")
        purchase("2027-01-10", qty = 5.0, at = "2026-12-03T10:00:00Z")
        sale(7.0)
        val rows = report().rows
        // يناير خلص خالص ⇒ ما بيظهرش؛ فبراير فاضل فيه ٣
        assertEquals(1, rows.size)
        assertEquals("2027-02-10", rows[0].expiry)
        assertEquals(3.0, rows[0].left, 0.001)
        // والتشغيلة اللي خلصت لسه موجودة في السجل بالسالب اللي اتصرف منها
        val ledger = Expiry.load(sql)
        assertEquals(2, ledger.batches.size)
        assertEquals(0.0, ledger.batches.first { it.batch.expiry == "2027-01-10" }.left, 0.001)
    }

    @Test
    fun the_report_is_fast_on_ten_thousand_invoices() {
        // ٢٠٠ صنف، ١٠٠٠ فاتورة شرا بتاريخ، و١٠ آلاف بيع — التقرير لازم يفتح في أقل من ثانية.
        fun head(id: String, type: String, day: String) = sql.exec(
            "INSERT INTO invoices(id, number, type, party_name, total, created_at, cairo_day, kept) VALUES(?,?,?,?,?,?,?,1)",
            listOf(id, "N-$id", type, "طرف", 100.0, day + "T10:00:00Z", day),
        )
        fun line(id: String, inv: String, pid: String, qty: Double, expiry: String?) = sql.exec(
            "INSERT INTO invoice_items(id, invoice_id, product_id, product_name, unit, qty, price, total, unit_factor, expiry_date) VALUES(?,?,?,?,?,?,?,?,1,?)",
            listOf(id, inv, pid, "صنف $pid", "قطعة", qty, 10.0, qty * 10.0, expiry),
        )
        for (i in 1..1000) {
            val day = String.format("2026-11-%02d", (i % 27) + 1)
            val inv = "pinv$i"
            head(inv, "purchase", day)
            line("pl$i", inv, "p" + ((i % 200) + 1), 100.0, String.format("2027-%02d-%02d", ((i % 12) + 1), ((i % 27) + 1)))
        }
        for (i in 1..10000) {
            val day = String.format("2026-12-%02d", (i % 27) + 1)
            val inv = "sinv$i"
            head(inv, "credit_sale", day)
            line("sl$i", inv, "p" + ((i % 200) + 1), 1.0, null)
        }
        val t = System.nanoTime()
        val r = report()
        val ms = (System.nanoTime() - t) / 1_000_000
        assertTrue("التقرير فتح في $ms مللي", ms < 1000)
        assertTrue("التقرير فاضي", r.count > 0)
        println("تقرير الصلاحيات على ١١٠٠٠ فاتورة: $ms مللي · ${r.count} صف")
    }
}
