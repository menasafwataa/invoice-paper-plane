package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **التكلفة تاريخ مش تكلفة النهاردة** (مراجع الفلوس، ١ يناير ٢٠٢٧):
 * فاتورة بيع قديمة بندها من غير تكلفة، أول ما تفتحها وتحفظ (حتى من غير أي تغيير) **ما تاخدش**
 * تكلفة كارت الصنف النهاردة — وإلا ربحها القديم بيتغيّر.
 */
class CostFreezeTest {

    private class Bench(val file: File, val conn: Connection, val store: BackupStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-cost", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return Bench(file, conn, store)
    }

    private fun exec(b: Bench, sql: String) = b.conn.createStatement().use { it.execute(sql) }

    private fun product(b: Bench, cost: Double) {
        exec(b, "INSERT OR REPLACE INTO products(id,name,unit,qty,cost_price,sale_price) VALUES('p1','صنف','قطعة',0,$cost,100)")
    }

    private fun sale(b: Bench, unitCost: Double?): String = b.store.saveInvoice(
        BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = null, partyName = "عميل",
            createdAt = "2026-06-01T10:00:00Z",
            lines = listOf(BackupStore.DraftLine(productId = "p1", productName = "صنف", unit = "قطعة", qty = 2.0, price = 100.0, unitCost = unitCost)),
        ),
    )

    private fun costOf(b: Bench, invoiceId: String): Double =
        (b.store.dumpQuery("SELECT COALESCE(unit_cost,0) FROM invoice_items WHERE invoice_id = ?", listOf(invoiceId))
            .firstOrNull()?.get(0) as? Number)?.toDouble() ?: -1.0

    /** **العيب**: بند مالوش تكلفة مخزّنة كان بياخد تكلفة الكارت وقت التعديل. */
    @Test
    fun editingAnOldSaleDoesNotStampTodaysCardCost() {
        val b = bench()
        product(b, 50.0)
        val id = sale(b, unitCost = 50.0)
        // بيانات قديمة: بند اتستورد من غير تكلفة
        exec(b, "UPDATE invoice_items SET unit_cost = 0 WHERE invoice_id = '$id'")
        // تكلفة الكارت النهاردة بقت ٩٠
        product(b, 90.0)

        // المستخدم فتح الفاتورة وحفظ من غير ما يلمس البند (الشاشة بتبعت COALESCE = 0)
        b.store.updateInvoice(
            id,
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = null, partyName = "عميل",
                createdAt = "2026-06-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(productId = "p1", productName = "صنف", unit = "قطعة", qty = 2.0, price = 100.0, unitCost = 0.0)),
                overrideTotal = 200.0,
            ),
        )
        assertEquals("التكلفة تفضل زي ما هي — مش ٩٠", 0.0, costOf(b, id), 0.01)
    }

    /** البند اللي كانت تكلفته مخزّنة بتفضل مخزّنة (مش تتغيّر لتكلفة النهاردة). */
    @Test
    fun storedCostSurvivesAnEdit() {
        val b = bench()
        product(b, 50.0)
        val id = sale(b, unitCost = 40.0)
        product(b, 90.0)
        b.store.updateInvoice(
            id,
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = null, partyName = "عميل",
                createdAt = "2026-06-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(productId = "p1", productName = "صنف", unit = "قطعة", qty = 2.0, price = 100.0, unitCost = 0.0)),
                overrideTotal = 200.0,
            ),
        )
        assertEquals(40.0, costOf(b, id), 0.01)
    }

    /** **حذف قايمة أسعار**: الرابط الميت ما يرجعش بعد نسخة/استعادة. */
    @Test
    fun deletingAPriceListDoesNotComeBackAfterRestore() {
        val b = bench()
        exec(b, "INSERT INTO parties(id,kind,name) VALUES('c1','customer','عميل')")
        exec(b, "INSERT INTO price_lists(id,name,is_default,created_ms) VALUES('l1','قايمة','0',0)")
        b.store.setPartyPriceList("c1", "l1")
        assertEquals("l1", b.store.partyPriceList("c1"))

        assertTrue(b.store.deletePriceList("l1"))
        assertEquals("الرابط اتشال", null, b.store.partyPriceList("c1"))

        val out = ByteArrayOutputStream()
        b.store.exportBackup(out)
        val c = bench()
        c.store.importBackup(ByteArrayInputStream(out.toByteArray()))
        assertEquals("ما رجعش بعد الاستعادة", null, c.store.partyPriceList("c1"))
    }
}
