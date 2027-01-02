package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager
import java.time.Instant

/**
 * **الإجماليات من الفترة كلها، مش من القايمة المحدودة** (ob-115).
 *
 * التلات تقارير (الفواتير · العملاء · الضريبة) كانت بتجمع الإجمالي من صفوف القايمة (٣٠٠ أو
 * ٢٠٠٠) — يعني على ١٣ ألف مستند الرقم اللي بيروح لمحاسب أقل من الحقيقة ومحدش بيقوله.
 * التست دي بتحط ٢٥٠٠ مستند في الفترة وتتأكد إن الأرقام كلها من الـ٢٥٠٠.
 */
class ReportsPeriodTotalsTest {

    private val n = 2500
    private val day = "2026-12-15"
    private val from = "2026-12-01"
    private val to = "2026-12-31"

    private fun store(): BackupStore {
        val path = "/tmp/reports-period.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(conn)) { File(path).length() }
        s.createSchema()
        // **إدخال مباشر**: ٢٥٠٠ مستند عبر `saveInvoice` بياخد دقايق، والمطلوب هنا الاستعلامات.
        conn.autoCommit = false
        val ps = conn.prepareStatement(
            "INSERT INTO invoices(id, number, number_tail, type, party_id, party_key, party_name, total, paid, " +
                "created_at, cairo_day, cairo_month, tax_amount, kept, payment_recorded) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        for (k in 1..n) {
            ps.setString(1, "inv-$k")
            ps.setString(2, "1$k")
            ps.setInt(3, k)
            ps.setString(4, "credit_sale")
            ps.setString(5, "p1")
            ps.setString(6, "p1")
            ps.setString(7, "عميل واحد")
            ps.setDouble(8, 100.0)
            ps.setDouble(9, 0.0)
            ps.setString(10, day + "T10:00:00Z")
            ps.setString(11, day)
            ps.setString(12, day.take(7))
            ps.setDouble(13, 14.0)
            ps.setInt(14, 1)
            ps.setInt(15, 1)
            ps.addBatch()
        }
        ps.executeBatch()
        conn.commit()
        conn.autoCommit = true
        return s
    }

    private fun summaryOf(sheet: Reports.Sheet, label: String): String =
        sheet.summary.first { it.label.startsWith(label) }.value

    @Test
    fun the_invoice_report_counts_the_whole_period_not_the_page() {
        val s = store()
        val sheet = Reports.sheet(s, Reports.Kind.INVOICES, from, to, to, Instant.now())
        assertEquals("عدد المستندات = ٢٥٠٠ مش ٣٠٠", n.toString(), summaryOf(sheet, "عدد المستندات"))
        // مجموع النوع: ٢٥٠٠ × ١٠٠ — بنقراه من السطر اللي اسمه نوع المستند (مش بنفترض الاسم).
        assertTrue(
            "مجموع النوع من الفترة كلها: " + sheet.summary.joinToString(" | ") { it.label + "=" + it.value },
            sheet.summary.any { it.label.contains("(") && it.value.startsWith("250,000.00") },
        )
        // القايمة نفسها لسه محدودة — وده مقصود (جدول عرض مش تقرير).
        assertEquals("جدول التفاصيل ٣٠٠", 300, sheet.blocks.first().rows.size)
    }

    @Test
    fun the_tax_report_nets_the_whole_period_not_two_thousand_rows() {
        val s = store()
        val sheet = Reports.sheet(s, Reports.Kind.TAX, from, to, to, Instant.now())
        // ٢٥٠٠ × ١٤ = ٣٥٬٠٠٠
        assertTrue("ضريبة البيع من الـ٢٥٠٠: " + summaryOf(sheet, "ضريبة البيع"), summaryOf(sheet, "ضريبة البيع").startsWith("35,000.00"))
        assertTrue("والصافي زيها: " + summaryOf(sheet, "الصافي"), summaryOf(sheet, "الصافي").startsWith("35,000.00"))
    }

    @Test
    fun the_customer_report_totals_the_whole_period() {
        val s = store()
        val sheet = Reports.sheet(s, Reports.Kind.BY_CUSTOMER, from, to, to, Instant.now())
        assertTrue("إجمالي المبيعات من الـ٢٥٠٠: " + summaryOf(sheet, "إجمالي المبيعات"), summaryOf(sheet, "إجمالي المبيعات").startsWith("250,000.00"))
        assertEquals("عدد العملاء ١", "1", summaryOf(sheet, "عدد العملاء"))
    }
}
