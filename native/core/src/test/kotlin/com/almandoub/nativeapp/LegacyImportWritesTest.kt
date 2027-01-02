package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.BackupFile
import com.almandoub.nativeapp.backup.BackupNumbers
import com.almandoub.nativeapp.backup.TestDb
import org.junit.Assert.assertEquals
import org.junit.Assume
import org.junit.Test
import java.io.File
import java.io.FileInputStream

/**
 * **ملف مينا القديم (٢٦ ديسمبر) على قاعدة فاضية** (٢ يناير ٢٠٢٧): اللي في الملف لازم يتكتب كله.
 *
 * ده التست اللي ما كانش موجود، واللي خلّى الاستعادة على تليفونه تعدّي البوابة وتقول «الأرقام ما
 * تطابقتش» والجهاز يفضل على بذرة التثبيت (١٢ صف) — صفر فواتير وصفر عملاء من الملف.
 */
class LegacyImportWritesTest {

    private val file = File("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")

    @Test
    fun his_real_file_writes_every_row_into_an_empty_database() {
        Assume.assumeTrue("نسخة مينا مش موجودة", file.exists())
        val fromFile = BackupFile.read(file).numbers
        println("== الملف: " + fromFile.totalRows + " صف · فواتير=" + fromFile.count("invoices") +
            " · بنود=" + fromFile.count("invoice_items") + " · عملاء=" + fromFile.count("customers") +
            " · موردين=" + fromFile.count("suppliers") + " · أصناف=" + fromFile.count("products"))

        val db = TestDb.open(File(TestDb.tempDir(), "empty-" + System.nanoTime() + ".db"))
        db.store.createSchema()
        db.store.markSchemaReady()
        val before = BackupNumbers.fromSql(db.sql)
        println("== القاعدة قبل: " + before.totalRows + " صف · " + before.rows)

        val stats = try {
            FileInputStream(file).use { db.store.importInto(it) }
        } catch (e: Throwable) {
            println("== الاستيراد رمى: " + e.javaClass.name + ": " + e.message)
            throw AssertionError("الاستيراد رمى: " + e.javaClass.simpleName + ": " + e.message, e)
        }
        println("== الاستيراد: جداول=" + stats.tables + " · صفوف=" + stats.rows +
            " · فواتير=" + stats.invoices + " · بنود=" + stats.items + " · سندات=" + stats.payments)

        val after = BackupNumbers.fromSql(db.sql)
        println("== القاعدة بعد: " + after.totalRows + " صف · " + after.rows)
        println("== ختم الاستيراد: " + db.store.importCheckLine())
        println("== الملف كله: " + fromFile.rows)
        println("== فرق الجداول (diffProjected): " + BackupNumbers.diffProjected(fromFile, after))
        println("== فرق الأرقام (diff): " + BackupNumbers.diff(fromFile, after))

        assertEquals("الفواتير المكتوبة لازم تساوي اللي في الملف", fromFile.count("invoices"), after.count("invoices"))
        assertEquals("البنود المكتوبة لازم تساوي اللي في الملف", fromFile.count("invoice_items"), after.count("invoice_items"))
        assertEquals(
            "الأطراف المكتوبة لازم تساوي اللي في الملف",
            fromFile.count("customers") + fromFile.count("suppliers"),
            after.count("customers") + after.count("suppliers"),
        )
    }
}
