package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.sql.DriverManager
import java.util.zip.GZIPOutputStream

/**
 * **الترقية على قاعدة كبيرة من غير OOM** (ob-116 · ب٣-٢٧).
 *
 * قبل كده `rebuildProjectionsFromChunks` كان بيجيب **كل شرائح القاعدة في الذاكرة مرة واحدة**
 * (`sql.query` بترجّع `List` كاملة)، فقاعدة ٣٠٠ ألف مستند (٤٩٠ ميجا) بتفشل على سقف ٨٠٠ ميجا،
 * و`schemaReady` تفضل false ⇒ الترقية تعيد نفسها كل فتحة ⇒ البرنامج ما يفتحش خالص.
 *
 * التست دي بتتبني قاعدة كبيرة (شرائح + جداول مشتقة فاضية) وتشغّل `migrate()` على سقف ٨٠٠ ميجا
 * (نفس سقف المشروع — `harness/build.gradle.kts`). **ثقيلة**، فبتشتغل بس لما `BIG_MIGRATE=1`.
 */
class MigrateMemoryTest {

    @Test
    fun a_big_database_migrates_within_the_project_heap_cap() {
        assumeTrue("تست ثقيلة — شغّلها بـBIG_MIGRATE=1", System.getenv("BIG_MIGRATE") == "1")
        val count = (System.getenv("BIG_MIGRATE_ROWS") ?: "100000").toInt()
        val path = "/tmp/big-migrate.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val store = BackupStore(JdbcSql(conn)) { File(path).length() }
        store.createSchema()
        store.markSchemaReady()
        // شرائح فواتير + بنود، والجداول المشتقة بتتمسح عشان الترقية تعيد بناءها من الشرائح.
        conn.autoCommit = false
        val ps = conn.prepareStatement("INSERT INTO chunks(tbl, seq, rows, data) VALUES(?,?,?,?)")
        for (k in 1..count) {
            val inv = "{\"id\":\"inv-$k\",\"number\":\"$k\",\"type\":\"credit_sale\",\"party_id\":\"p1\"," +
                "\"party_name\":\"عميل\",\"total\":100.0,\"paid\":0.0,\"created_at\":\"2026-12-15T10:00:00Z\"," +
                "\"cairo_day\":\"2026-12-15\"}"
            ps.setString(1, "invoices"); ps.setInt(2, k); ps.setInt(3, 1)
            ps.setBytes(4, gz(inv))
            ps.addBatch()
            if (k % 2000 == 0) ps.executeBatch()
        }
        ps.executeBatch()
        conn.commit()
        conn.autoCommit = true
        conn.createStatement().execute("DELETE FROM invoices")
        conn.createStatement().execute("DELETE FROM invoice_raw")

        val t0 = System.currentTimeMillis()
        var last = ""
        store.migrate { last = it }
        val ms = System.currentTimeMillis() - t0
        val rt = Runtime.getRuntime()
        println("== ترقية $count مستند: $ms مللي · أقصى ذاكرة مستخدمة ${(rt.totalMemory() - rt.freeMemory()) / (1024 * 1024)} ميجا · آخر رسالة: $last")
        assertEquals("كل الفواتير رجعت", count, store.countInvoices())
        File(path).delete()
    }

    private fun gz(text: String): ByteArray {
        val out = ByteArrayOutputStream()
        GZIPOutputStream(out, 1 shl 15).use { it.write(text.toByteArray(Charsets.UTF_8)) }
        return out.toByteArray()
    }
}
