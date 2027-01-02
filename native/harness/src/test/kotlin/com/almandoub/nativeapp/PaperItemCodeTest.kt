package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **كود الصنف على الورق** (ob-111a): ob-95c حطّ عمود `promo_saved` في `SELECT` البنود قبل
 * `p.code`، والقارئ فضل بياخد العمود ١٣ ⇒ الكود بقى `null` في كل فاتورة، و`Paper` بيطبع الكود
 * بس لو مش فاضي، فاختفى من كل ورقة. التست دي بتقرا الورق المطبوع نفسه — لو العمود اتزحزح تاني،
 * الورقة تفضى والاختبار يقع.
 */
class PaperItemCodeTest {

    private fun store(): BackupStore {
        val path = "/tmp/paper-item-code.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(conn)) { File(path).length() }
        s.createSchema()
        s.saveItem(BackupStore.ItemDraft(name = "صنف بكود", code = "7001", unit = "قطعة", salePrice = 100.0))
        return s
    }

    @Test
    fun the_item_code_reaches_every_printed_paper() {
        val s = store()
        val pid = s.itemsPage(0, 1, "7001").first().id
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale",
                partyId = null,
                partyName = "",
                createdAt = "2026-12-20T10:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(
                        productId = pid, productName = "صنف بكود", unit = "قطعة",
                        qty = 1.0, price = 100.0,
                    ),
                ),
            ),
        )
        val d = s.invoiceDetail(id)!!
        assertEquals("الكود لازم يوصل للبند من القاعدة", "7001", d.lines.first().code)
        val ctx = Paper.Ctx(storeName = "محل")
        assertTrue("الكود على ورقة A4", Paper.printHtml(d, ctx).contains("7001"))
        assertTrue("الكود على الحراري", Paper.thermalHtml(d, ctx).contains("7001"))
        assertTrue("الكود في المشاركة", Paper.shareText(d, ctx).contains("[7001]"))
    }
}
