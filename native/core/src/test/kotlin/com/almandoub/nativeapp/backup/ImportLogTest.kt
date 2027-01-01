package com.almandoub.nativeapp.backup

import com.almandoub.nativeapp.BackupStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * **سطر سجل لكل مستند مستورد** (قرار مينا، ١ يناير ٢٠٢٧): كل فاتورة وكل سند جاي من ملف
 * نسخة احتياطية بياخد سطر واحد في `activity_log` بـ`action = "مستورد"` — من غير ما يلمس
 * أي رقم في المستند.
 *
 * اللي بيتقاس:
 * 1. العدد = عدد الفواتير + عدد السندات بالظبط، ومفيش تكرار.
 * 2. نوع المستند صح (`invoice` / `voucher`).
 * 3. **إعادة الاستيراد ما بتضاعفش السجل** (الاستيراد استبدال كامل، مش تراكم).
 * 4. أرقام المستندات ما اتغيّرتش.
 */
class ImportLogTest {

    private fun shape() = RealSizeData.Shape(
        invoices = 40, customers = 8, suppliers = 2, products = 12,
        payments = 15, movements = 5, expenses = 2, cheques = 1, priceLists = 1,
    )

    @Test
    fun every_imported_document_gets_one_log_row() {
        val dir = TestDb.tempDir()
        val source = File(dir, "src.json.gz")
        RealSizeData.write(source, shape())

        val db = TestDb.open(File(dir, "a.db"))
        val stats = source.inputStream().use { db.store.importBackup(it) }
        val expected = stats.invoices + stats.payments
        assertTrue("ملف فاضي؟", expected > 0)

        val rows = (db.sql.query("SELECT COUNT(*) FROM activity_log WHERE action = ?", listOf(BackupStore.IMPORT_ACTION))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        assertEquals("سطر لكل مستند + سند", expected, rows)

        val distinct = (db.sql.query(
            "SELECT COUNT(DISTINCT doc_id) FROM activity_log WHERE action = ?", listOf(BackupStore.IMPORT_ACTION),
        ).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        assertEquals("فيه مستند ليه أكتر من سطر", expected, distinct)

        val invoiceLogs = (db.sql.query(
            "SELECT COUNT(*) FROM activity_log WHERE action = ? AND doc_type = 'invoice'",
            listOf(BackupStore.IMPORT_ACTION),
        ).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        assertEquals("سطور الفواتير", stats.invoices, invoiceLogs)

        val voucherLogs = (db.sql.query(
            "SELECT COUNT(*) FROM activity_log WHERE action = ? AND doc_type = 'voucher'",
            listOf(BackupStore.IMPORT_ACTION),
        ).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        assertEquals("سطور السندات", stats.payments, voucherLogs)

        // الأرقام ما اتغيّرتش: إجمالي الفواتير زي ما هو في القاعدة بعد الاستيراد
        val totalBefore = (db.sql.query("SELECT COALESCE(SUM(total),0) FROM invoices").firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0

        // **إعادة الاستيراد ما بتضاعفش السجل**
        source.inputStream().use { db.store.importBackup(it) }
        val rowsAgain = (db.sql.query("SELECT COUNT(*) FROM activity_log WHERE action = ?", listOf(BackupStore.IMPORT_ACTION))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        assertEquals("إعادة الاستيراد ضاعفت السجل", expected, rowsAgain)

        val totalAfter = (db.sql.query("SELECT COALESCE(SUM(total),0) FROM invoices").firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0
        assertEquals("الاستيراد التاني غيّر رقم", totalBefore, totalAfter, 0.0001)
    }
}
