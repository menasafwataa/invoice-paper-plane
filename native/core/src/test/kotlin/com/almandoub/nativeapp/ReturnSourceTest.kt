package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **المرتجع** (مراجع الفلوس، ١ يناير ٢٠٢٧):
 * ١. خصم السطر بينتقل من الأصل للمرتجع — العميل ما ياخدش أكتر من اللي دفع.
 * ٢. الكمية المرتجعة قبل كده معروفة لكل صنف، فممكن يتحط سقف.
 */
class ReturnSourceTest {

    private class Bench(val file: File, val conn: Connection, val store: BackupStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-return", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return Bench(file, conn, store)
    }

    private fun sale(b: Bench, qty: Double, discountKind: String?, discountValue: Double): String =
        b.store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = null, partyName = "عميل",
                createdAt = "2027-01-02T10:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(
                        productId = "p1", productName = "صنف", unit = "قطعة",
                        qty = qty, price = 100.0, discountKind = discountKind, discountValue = discountValue,
                    ),
                ),
            ),
        )

    private fun doReturn(b: Bench, refId: String, qty: Double): String =
        b.store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "sale_return", partyId = null, partyName = "عميل",
                createdAt = "2027-01-05T10:00:00Z", refInvoiceId = refId,
                lines = listOf(BackupStore.DraftLine(productId = "p1", productName = "صنف", unit = "قطعة", qty = qty, price = 100.0)),
            ),
        )

    @Test
    fun lineDiscountTravelsToTheReturn() {
        val b = bench()
        val ref = sale(b, qty = 1.0, discountKind = "percent", discountValue = 10.0)
        val src = b.store.returnSource(ref)
        assertEquals("نوع الخصم", "percent", src!!.lines.first().discountKind)
        assertEquals("قيمة الخصم", 10.0, src.lines.first().discountValue, 0.01)
    }

    @Test
    fun returnedQuantityIsKnown() {
        val b = bench()
        val ref = sale(b, qty = 3.0, discountKind = null, discountValue = 0.0)
        assertEquals("قبل أي مرتجع", 0.0, b.store.returnedQty(ref)["p1"] ?: 0.0, 0.01)
        doReturn(b, ref, qty = 1.0)
        assertEquals("بعد مرتجع ١", 1.0, b.store.returnedQty(ref)["p1"] ?: 0.0, 0.01)
        doReturn(b, ref, qty = 2.0)
        assertEquals("بعد التاني — السقف ٣", 3.0, b.store.returnedQty(ref)["p1"] ?: 0.0, 0.01)
    }

    /** **مرتجع فيه كاش بيتمسح** (عيب ٩): سند ردّ الكاش جزء من المرتجع مش سند مربوط. */
    @Test
    fun cashReturnCanBeDeleted() {
        val b = bench()
        b.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val party = b.store.dumpQuery("SELECT id FROM parties WHERE name = 'عميل'").first()[0] as String
        val ref = b.store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party, partyName = "عميل",
                createdAt = "2027-01-02T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(productId = "p1", productName = "صنف", unit = "قطعة", qty = 2.0, price = 100.0)),
            ),
        )
        val ret = b.store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "sale_return", partyId = party, partyName = "عميل",
                createdAt = "2027-01-05T10:00:00Z", refInvoiceId = ref, refundCash = 100.0,
                lines = listOf(BackupStore.DraftLine(productId = "p1", productName = "صنف", unit = "قطعة", qty = 1.0, price = 100.0)),
            ),
        )
        val refunds = b.store.dumpQuery("SELECT COUNT(*) FROM payments WHERE id = ?", listOf("refund-$ret")).first()[0] as Number
        assertEquals("سند ردّ الكاش اتعمل", 1, refunds.toInt())

        assertEquals("الحذف لازم ينجح", null, b.store.deleteInvoice(ret))
        val after = b.store.dumpQuery("SELECT COUNT(*) FROM payments WHERE id = ?", listOf("refund-$ret")).first()[0] as Number
        assertEquals("سند ردّ الكاش اتشال معاه", 0, after.toInt())
    }
}
