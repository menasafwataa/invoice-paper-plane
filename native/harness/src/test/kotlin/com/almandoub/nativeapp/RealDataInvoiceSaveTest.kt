package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **حفظ فاتورة على قاعدة مينا الحقيقية** — مش قاعدة مولّدة.
 *
 * بياخد نسخة من قاعدته (من `/tmp/menatest/db`)، بيفتحها بنفس `BackupStore`، وبيسجّل فاتورة بيع
 * آجل على طرف موجود. الهدف: نمسك عيب «`table invoices has no column named created_by`» قبل أي بيلد.
 * لو الملف مش موجود، التست بيتخطى نفسه (زي باقي تستات `RealData`).
 */
class RealDataInvoiceSaveTest {

    @Test
    fun a_credit_sale_saves_on_menas_real_database() {
        val src = File("/tmp/menatest/db")
        org.junit.Assume.assumeTrue("قاعدة مينا مش موجودة", src.exists())
        println("REALDB: قاعدة مينا موجودة — التجربة بتشتغل على " + src.length() + " بايت")
        val path = "/tmp/menatest/run-" + System.nanoTime() + ".db"
        src.copyTo(File(path), overwrite = true)
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val store = BackupStore(JdbcSql(conn)) { File(path).length() }
        store.createSchema()

        val before = (store.sql.query("SELECT COUNT(*) FROM invoices", emptyList<String>())
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        val party = store.sql.query(
            "SELECT id, name FROM parties WHERE kind = 'customer' ORDER BY name LIMIT 1", emptyList<String>(),
        ).firstOrNull()
        assertNotNull("فيه طرف عميل في قاعدة مينا", party)
        val pid = party!![0] as String
        val pname = party[1] as? String ?: ""
        val balanceBefore = store.partyBalanceOf(pid)

        val id = store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale",
                partyId = pid,
                partyName = pname,
                createdAt = java.time.Instant.now().toString(),
                lines = listOf(
                    BackupStore.DraftLine(
                        productId = null, productName = "صنف تجربة", unit = "قطعة", qty = 2.0, price = 50.0,
                    ),
                ),
            ),
        )

        val after = (store.sql.query("SELECT COUNT(*) FROM invoices", emptyList<String>())
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        assertEquals("الفاتورة اتضافت مرة واحدة", before + 1, after)
        val detail = store.invoiceDetail(id)
        assertNotNull("الفاتورة موجودة في invoiceDetail", detail)
        assertEquals("الإجمالي ٢ × ٥٠", 100.0, detail!!.total, 0.01)
        assertEquals("الطرف زي ما هو", pid, detail.partyId)
        val balanceAfter = store.partyBalanceOf(pid)
        assertEquals("رصيد الطرف اتحرك بقيمة الفاتورة", 100.0, Money.round2(balanceAfter - balanceBefore), 0.01)
        assertTrue("رقم المستند مش فاضي", detail.number.isNotBlank())
        conn.close()
        File(path).delete()
    }
}
