package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **تكلفة الصنف من أحدث فاتورة شراء بالتاريخ** (قرار مينا ١ يناير، ٧:٥١ و٧:٥٣).
 *
 * مش آخر فاتورة اتحفظت: لو سجّلت شراء ٥ يناير **بعد** شراء ٢٠ يناير، الكارت لازم ياخد سعر
 * ٢٠ يناير — التاريخ هو الحاكم، ووقت الحفظ مش حاكم.
 */
class PurchaseCostByDateTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-costbydate", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun purchase(s: BackupStore, supplier: String, item: String, price: Double, day: String): String =
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "purchase", partyId = supplier, partyName = "مورد",
                createdAt = day + "T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, price)),
            ),
        )

    @Test
    fun the_card_takes_the_newest_invoice_date_not_the_last_saved_one() {
        val s = bench()
        val supplier = s.saveParty(BackupStore.PartyDraft(kind = "supplier", name = "مورد"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))

        // الأحدث تاريخًا بيتسجل الأول
        purchase(s, supplier, item, 20.0, "2027-01-20")
        assertEquals("شراء ٢٠ يناير", 20.0, s.costPrice(item), 0.001)

        // والأقدم تاريخًا بيتسجل بعده — **ما ياخدش الأولوية**
        purchase(s, supplier, item, 5.0, "2027-01-05")

        assertEquals("الكارت على تاريخ ٢٠ يناير", 20.0, s.costPrice(item), 0.001)
        assertEquals(
            "وآخر سعر شراء المعروض هو نفسه",
            20.0,
            s.lastPurchasePrice(item)!!.unitCost,
            0.001,
        )
        assertEquals("وتاريخه ٢٠ يناير", "2027-01-20T10:00:00Z", s.lastPurchasePrice(item)!!.date)
    }

    @Test
    fun editing_an_old_purchase_does_not_move_the_card_back() {
        val s = bench()
        val supplier = s.saveParty(BackupStore.PartyDraft(kind = "supplier", name = "مورد"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))

        purchase(s, supplier, item, 20.0, "2027-01-20")
        val old = purchase(s, supplier, item, 5.0, "2027-01-05")
        assertEquals(20.0, s.costPrice(item), 0.001)

        // تعديل الشراء القديم بسعر أعلى — لسه أقدم تاريخًا، فالكارت ما يتغيّرش
        val edited = BackupStore.InvoiceDraft(
            type = "purchase", partyId = supplier, partyName = "مورد",
            createdAt = "2027-01-05T10:00:00Z",
            lines = listOf(BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, 7.0)),
        )
        assertTrue("التعديل نجح", s.updateInvoice(old, edited))

        assertEquals("الكارت لسه على ٢٠ يناير", 20.0, s.costPrice(item), 0.001)
    }
}
