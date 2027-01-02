package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **تعبئة `promo_saved` للفواتير القديمة** (ob-111b): العمود جديد، فكل بند قبل ob-95c قيمته
 * فاضية ⇒ سطر «وفّرت» بقى صفر واختفى من ورق كل فاتورة قديمة. التعبئة بتحصل مرة واحدة عند فتح
 * القاعدة، من خصم السطر، وما بتغيّرش أي إجمالي.
 */
class PromoBackfillTest {

    @Test
    fun an_old_line_gets_its_saving_back_and_totals_do_not_move() {
        val path = "/tmp/promo-backfill.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(conn)) { File(path).length() }
        s.createSchema()
        s.saveItem(BackupStore.ItemDraft(name = "صنف عرض", code = "7003", unit = "قطعة", salePrice = 100.0))
        val pid = s.itemsPage(0, 1, "7003").first().id
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale", partyId = null, partyName = "",
                createdAt = "2026-12-20T10:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(
                        productId = pid, productName = "صنف عرض", unit = "قطعة",
                        qty = 12.0, price = 100.0,
                        discountKind = "percent", discountValue = 5.0,
                        promoName = "عرض ٥٪", promoSaved = 60.0,
                    ),
                ),
            ),
        )
        val before = s.invoiceDetail(id)!!
        val amount = before.lines.first().discountAmount
        assertEquals("خصم السطر = ٦٠", 60.0, amount, 0.001)

        // **صف قديم بالحرف**: العمود موجود وفاضي، واسم العرض والخصم على السطر، والعلامة لسه
        // ما اتحطتش (زي أول فتحة بعد التحديث على جهاز مينا).
        conn.createStatement().execute("UPDATE invoice_items SET promo_saved = NULL")
        conn.createStatement().execute("DELETE FROM meta WHERE key = 'promo_saved_backfill'")
        assertEquals("قبل التعبئة التوفير صفر", 0.0, s.invoiceDetail(id)!!.lines.first().promoSaved, 0.001)

        s.ensureAdditions()
        val after = s.invoiceDetail(id)!!
        assertEquals("التوفير اتعبی من خصم السطر", amount, after.lines.first().promoSaved, 0.001)
        assertEquals("الإجمالي ما اتغيّرش", before.total, after.total, 0.001)
        val ctx = Paper.Ctx(storeName = "محل")
        assertTrue("سطر التوفير رجع لورق A4", Paper.printHtml(after, ctx).contains("وفّرت"))
        assertTrue("ورجع للحراري كمان", Paper.thermalHtml(after, ctx).contains("وفّرت"))
    }
}
