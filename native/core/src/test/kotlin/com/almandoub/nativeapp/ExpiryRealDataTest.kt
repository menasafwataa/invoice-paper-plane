package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.TestSql
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.Test
import java.io.File
import java.io.FileInputStream
import java.sql.DriverManager

/**
 * **زمن `Expiry.load` على بيانات مينا الحقيقية** (٢ يناير ٢٠٢٧ · ob-113).
 *
 * المطلوب: تقرير الصلاحية يفضل يفتح في أقل من نص ثانية على أصنافه الحقيقية. القياس هنا
 * **٣ تشغيلات منفصلة** على نفس القاعدة بعد تسخين واحد، وكل رقم بيتطبع لوحده — مفيش متوسط.
 */
class ExpiryRealDataTest {

    private val backupPath = "/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz"

    @Test
    fun load_time_on_menas_real_data() {
        val file = File(backupPath)
        Assume.assumeTrue("نسخة مينا الحقيقية مش موجودة: $backupPath", file.exists())

        Class.forName("org.sqlite.JDBC")
        val dbFile = File.createTempFile("expiry-real", ".db")
        dbFile.deleteOnExit()
        val conn = DriverManager.getConnection("jdbc:sqlite:" + dbFile.absolutePath)
        try {
            val sql = TestSql(conn)
            val store = BackupStore(sql)
            store.createSchema()
            store.markSchemaReady()
            // `importBackup` بيفك الضغط بنفسه — بنمرر الملف كما هو.
            FileInputStream(file).use { store.importBackup(it) }

            for (q in listOf(
                "SELECT COUNT(*) FROM invoices",
                "SELECT COUNT(*) FROM invoice_items",
                "SELECT COUNT(*) FROM invoice_items WHERE expiry_date IS NOT NULL AND expiry_date <> ''",
                "SELECT COUNT(*) FROM stock_movements WHERE kind = 'count'",
                "SELECT COUNT(*) FROM invoices WHERE type = 'purchase_return'",
            )) {
                println("== بيانات: $q → " + (sql.query(q, emptyList()).firstOrNull()?.get(0)))
            }

            // تسخين: أول نداء بيحضّر الـJIT ومياخدش الرقم الأول.
            val warm = Expiry.load(sql)

            val times = ArrayList<Long>()
            repeat(3) { i ->
                val t0 = System.nanoTime()
                val ledger = Expiry.load(sql)
                val ms = (System.nanoTime() - t0) / 1_000_000
                times.add(ms)
                println("== تشغيل ${i + 1}: $ms مللي · تشغيلات ${ledger.batches.size} · جرد ناقص البيانات ${ledger.countsMissingData}")
                assertTrue("تشغيل ${i + 1} فوق نص ثانية: $ms مللي", ms < 500)
            }
            println("== تسخين: ${warm.batches.size} تشغيلة · الثلاثة: $times")
            // **بياناته الحقيقية مفيهاش ولا بند شرا بتاريخ انتهاء** (٠ من ٥٤٬٢٨٧ بند)، فالتقرير
            // فاضي عنده النهاردة. الرقم فوق بيقيس المسار الفاضي بس — عشان كده في تست تاني بالحجم.
        } finally {
            conn.close()
        }
    }
}
