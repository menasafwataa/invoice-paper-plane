package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **سعر الشراء على الكارت بعد حذف آخر شراء** (مراجعة ١ يناير).
 *
 * `cost_price` بيتكتب من فاتورة الشراء، وكان بيفضل عليها بعد حذف الفاتورة — يعني الكارت
 * بيشاور على مستند مش موجود، والكارت ١٢ والفاتورة الأخيرة ١٠.
 */
class PurchaseCostAfterDeleteTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-purchase-cost", ".db")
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
    fun deleting_the_last_purchase_puts_the_card_back_on_the_previous_price() {
        val s = bench()
        val supplier = s.saveParty(BackupStore.PartyDraft(kind = "supplier", name = "مورد"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))

        purchase(s, supplier, item, 10.0, "2027-01-01")
        assertEquals("أول شراء", 10.0, s.costPrice(item), 0.001)

        val second = purchase(s, supplier, item, 12.0, "2027-01-02")
        assertEquals("الكارت على آخر شراء", 12.0, s.costPrice(item), 0.001)

        assertNull(s.deleteInvoice(second))

        // **الكارت ما يفضلش على مستند متمسوح**
        assertEquals("الكارت رجع لسعر الشراء الباقي", 10.0, s.costPrice(item), 0.001)
        assertEquals(
            "والكارت = آخر سعر شراء باقي",
            s.lastPurchasePrice(item)!!.unitCost,
            s.costPrice(item),
            0.001,
        )
    }

    @Test
    fun the_invoice_counter_matches_the_list() {
        val s = bench()
        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))
        repeat(3) { i ->
            s.saveInvoice(
                BackupStore.InvoiceDraft(
                    type = "credit_sale", partyId = party, partyName = "عميل",
                    createdAt = "2027-01-0${i + 1}T10:00:00Z",
                    lines = listOf(BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, 100.0)),
                ),
            )
        }

        // **رقم واحد**: العدّاد = عدد القايمة = العدّاد المفلتر
        assertEquals(
            "عدّاد الرئيسية = عدّاد القايمة",
            s.countInvoicesFiltered(BackupStore.InvoiceFilter()),
            s.countInvoices(),
        )
        assertEquals(
            "وعدد القايمة فعلًا",
            s.pageInvoicesFiltered(0, 100, BackupStore.InvoiceFilter()).size,
            s.countInvoices(),
        )
    }
}
