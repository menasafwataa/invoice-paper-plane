package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **«المتاح» في البيع والشراء**: الرقم من الرصيد المعروض (المخزّن + حركة المستندات)،
 * وبيتغيّر بعد الحفظ — صنف ٤٨، بيع ٨، يبقى ٤٠.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class AvailableStockTest {
    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun selling_eight_leaves_forty_available() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف المتاح", salePrice = 10.0, qty = 48.0))
        assertEquals("الرصيد الابتدائي", 48.0, s.itemDetail(item)!!.onHand, 0.001)

        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل المتاح", phone = null, openingBalance = 0.0))
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party, partyName = "عميل المتاح",
                createdAt = java.time.Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(item, "صنف المتاح", "حبة", qty = 8.0, price = 10.0)),
            ),
        )
        val after = s.itemDetail(item)!!.onHand
        println("== المتاح: ٤٨ ← $after بعد بيع ٨")
        assertEquals("المتاح بعد البيع", 40.0, after, 0.001)

        // وفي الشراء: نفس الرقم، وشراء ١٢ يزوّده
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "purchase", partyId = party, partyName = "عميل المتاح",
                createdAt = java.time.Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(item, "صنف المتاح", "حبة", qty = 12.0, price = 10.0)),
            ),
        )
        val afterPurchase = s.itemDetail(item)!!.onHand
        println("== المتاح بعد شراء ١٢: $afterPurchase")
        assertEquals("المتاح بعد الشراء", 52.0, afterPurchase, 0.001)
    }

    /** الصفر بيظهر «٠» مش مخفي ولا سالب. */
    @Test
    fun zero_stock_is_zero_not_missing() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف صفر", salePrice = 5.0, qty = 0.0))
        val d = s.itemDetail(item)!!
        assertEquals(0.0, d.onHand, 0.001)
        assertEquals("0", Paper.qtyText(d.onHand))
    }
}
