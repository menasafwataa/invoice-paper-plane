package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **توفير العرض ما يتغيّرش بتعديل الخصم** (ob-95): `promo_saved` بيتحفظ على البند وقت التطبيق،
 * فلو المستخدم زوّد الخصم بإيده بعد كده، سطر «وفّرت … من عروض الكميات» يفضل رقم العرض.
 */
class PromoSavedTest {

    private fun store(): BackupStore {
        val path = "/tmp/promo-saved.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(conn)) { File(path).length() }
        s.createSchema()
        s.saveItem(BackupStore.ItemDraft(name = "صنف تجربة", code = "9001", unit = "قطعة", salePrice = 100.0))
        return s
    }

    @Test
    fun the_offer_saving_is_frozen_and_a_manual_discount_does_not_raise_it() {
        val s = store()
        val productId = s.itemsPage(0, 1, "9001").first().id
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale",
                partyId = null,
                partyName = "",
                createdAt = "2026-12-20T10:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(
                        productId = productId, productName = "صنف تجربة", unit = "قطعة",
                        qty = 10.0, price = 100.0,
                        // المستخدم زوّد الخصم بإيده لـ٢٠٪ بعد ما العرض (٥٪) اتطبق.
                        discountKind = "percent", discountValue = 20.0,
                        promoName = "عرض ١٠ قطع",
                        promoSaved = 50.0,
                    ),
                ),
            ),
        )
        val line = s.invoiceDetail(id)!!.lines.first()
        assertEquals("اسم العرض لسه على البند", "عرض ١٠ قطع", line.promoName)
        assertEquals("التوفير المحفوظ = رقم العرض مش الخصم اليدوي", 50.0, line.promoSaved, 0.001)
        assertEquals("والخصم اليدوي زي ما هو", 20.0, line.discountValue, 0.001)
    }
}
