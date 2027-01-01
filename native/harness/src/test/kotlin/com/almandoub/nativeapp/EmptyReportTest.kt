package com.almandoub.nativeapp

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **الفترة الفاضية بتقول «مفيش بيانات» — مش صفر.**
 *
 * الفرق بين رقم حقيقي ورقم مخترع: صفر في تقرير الأرباح معناه «ربحت صفر»، وده كلام مختلف خالص
 * عن «مفيش فواتير في الفترة». كل تقرير لازم يقول التاني لما مفيش بيانات.
 */
class EmptyReportTest {

    private fun emptyStore(): BackupStore {
        val path = "/tmp/empty-report-test.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:$path")
        val store = BackupStore(JdbcSql(conn)) { File(path).length() }
        store.createSchema()
        return store
    }

    @Test
    fun every_report_says_there_is_no_data_instead_of_zero() {
        val store = emptyStore()
        for (kind in Reports.Kind.values()) {
            // **الأرباح وأعمار الديون ليهم بوابة**: مش بيتقروا من `sheet` خالص — ليهم تستات لوحدهم.
            if (kind == Reports.Kind.PROFIT || kind == Reports.Kind.AGING) continue
            val sheet = Reports.sheet(store, kind, "2026-12-01", "2026-12-31", "2026-12-31")
            // **BY_EMPLOYEE** لسه مربوط ببيانات مش موجودة أصلًا (الموظف على الفاتورة)، ورسالته
            // بتقول كده بالنص — فالمطلوب منه يشرح، مش كلمة «مفيش» بالذات.
            if (kind == Reports.Kind.BY_EMPLOYEE) {
                assertTrue("${kind}: لازم يشرح إن البيانات مش موجودة", sheet.note.isNotBlank())
            } else {
                assertTrue("${kind}: لازم يقول مفيش بيانات — النص: ${sheet.note}", sheet.note.contains("مفيش"))
            }
            assertTrue("${kind}: مفيش صفوف مخترعة", sheet.blocks.all { it.rows.isEmpty() })
            assertTrue("${kind}: مفيش مجاميع صفر", sheet.summary.isEmpty())
        }
    }

    /** **الأرباح بالتصريح**: فترة فاضية بتقول «مفيش» — مش صفر ربح. */
    @Test
    fun the_profit_report_says_there_is_no_data_when_the_period_is_empty() {
        val store = emptyStore()
        val grant = PaidEntitlement.grant(PaidFeature.PROFIT, Entitlement.Paid("2027-12-31", "fp", 365))!!
        val sheet = Reports.profit(store, "2026-12-01", "2026-12-31", java.time.Instant.now(), grant)
        assertTrue("لازم يقول مفيش بيانات — النص: ${sheet.note}", sheet.note.contains("مفيش"))
        assertTrue("مفيش مجاميع صفر", sheet.summary.isEmpty())
    }
}
