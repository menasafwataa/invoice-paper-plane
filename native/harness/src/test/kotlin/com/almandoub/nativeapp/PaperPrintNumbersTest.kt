package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **الورق لازم يضرب صح، وسطر التوفير يظهر على الحراري** (ob-111e / ob-111f).
 */
class PaperPrintNumbersTest {

    private fun store(): BackupStore {
        val path = "/tmp/paper-numbers.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(conn)) { File(path).length() }
        s.createSchema()
        s.saveItem(BackupStore.ItemDraft(name = "صنف كسر", code = "7002", unit = "كيلو", salePrice = 33.335))
        return s
    }

    private fun invoice(s: BackupStore, draft: BackupStore.InvoiceDraft): BackupStore.InvoiceDetail {
        val pid = s.itemsPage(0, 1, "7002").first().id
        val id = s.saveInvoice(
            draft.copy(
                type = "cash_sale", partyId = null, partyName = "",
                lines = draft.lines.map { it.copy(productId = pid, productName = "صنف كسر", unit = "كيلو") },
            ),
        )
        return s.invoiceDetail(id)!!
    }

    /** ٣ × ٣٣٫٣٣٥ = ١٠٠٫٠٠ — الورق ما يطبعش «٣ × ٣٣٫٣٤». */
    @Test
    fun the_printed_multiplication_is_true() {
        val s = store()
        val d = invoice(
            s,
            BackupStore.InvoiceDraft(
                type = "cash_sale", partyId = null, partyName = "",
                createdAt = "2026-12-20T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(productId = null, productName = "", unit = null, qty = 3.0, price = 33.335)),
            ),
        )
        assertEquals("إجمالي السطر زي ما هو", 100.0, d.lines.first().total, 0.001)
        val ctx = Paper.Ctx(storeName = "محل")
        val texts = listOf(Paper.shareText(d, ctx), Paper.printHtml(d, ctx), Paper.thermalHtml(d, ctx))
        for (t in texts) {
            assertFalse("سعر مقرّب بيكذّب الضرب", t.contains("33.34"))
            assertTrue("السعر بالدقة اللي تضرب صح", t.contains("33.335"))
            assertTrue("والإجمالي زي ما هو", t.contains("100.00"))
        }
    }

    /** فاتورة ١٢ × ١٠٠ بعرض ٥٪: الحراري لازم يقول «وفّرت ٦٠». */
    @Test
    fun the_thermal_receipt_shows_the_offer_saving() {
        val s = store()
        val d = invoice(
            s,
            BackupStore.InvoiceDraft(
                type = "cash_sale", partyId = null, partyName = "",
                createdAt = "2026-12-20T10:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(
                        productId = null, productName = "", unit = null,
                        qty = 12.0, price = 100.0,
                        discountKind = "percent", discountValue = 5.0,
                        promoName = "عرض ٥٪", promoSaved = 60.0,
                    ),
                ),
            ),
        )
        val thermal = Paper.thermalHtml(d, Paper.Ctx(storeName = "محل"))
        assertTrue("الحراري فيه سطر التوفير", thermal.contains("وفّرت"))
        assertTrue("وبمبلغ التوفير", thermal.contains("60.00"))
    }
}
