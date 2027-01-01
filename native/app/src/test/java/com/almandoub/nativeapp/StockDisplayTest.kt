package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.time.Instant

/**
 * **الرقم اللي على الشاشة هو اللي بيتحسب وقت العرض** — مش رقم اتكتب مرة في الميرور وقت الحفظ.
 * العيب اللي اتقاس على الويب: صنف مخزّن ١٠، اتحفظت عليه فاتورة شراء ٥، والشاشة قالت ١٠.
 *
 * القاعدة هنا: المعروض = المخزّن + حركة المستندات (والمستند اللي `stock_applied` بيتشال من الحساب
 * عشان ما يتعدّش مرتين). الاختبارات دي بتعدّي من نفس مسار الحفظ الحقيقي، وبعدها بتقرا الشاشة.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class StockDisplayTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun shown(s: BackupStore, id: String): Double =
        s.itemsPage(0, 500, null).first { it.id == id }.onHand

    private fun stored(s: BackupStore, id: String): Double =
        s.itemsPage(0, 500, null).first { it.id == id }.stored

    private fun invoice(s: BackupStore, type: String, itemId: String, name: String, qty: Double) =
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = type,
                partyId = null,
                partyName = "",
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(itemId, name, null, qty = qty, price = 10.0)),
            ),
        )

    @Test
    fun stored_ten_plus_an_offline_purchase_of_five_shows_fifteen() {
        val s = store()
        val id = s.saveItem(BackupStore.ItemDraft(name = "صنف أ", qty = 10.0, salePrice = 20.0, costPrice = 12.0))
        assertEquals("قبل أي حركة", 10.0, shown(s, id), 0.001)
        invoice(s, "purchase", id, "صنف أ", 5.0)
        assertEquals("المخزّن المكتوب ما اتغيّرش", 10.0, stored(s, id), 0.001)
        assertEquals("المعروض = ١٠ + ٥", 15.0, shown(s, id), 0.001)
    }

    @Test
    fun an_item_with_no_stored_quantity_plus_a_purchase_of_seven_shows_seven() {
        val s = store()
        val id = s.saveItem(BackupStore.ItemDraft(name = "صنف ب", qty = 0.0, salePrice = 20.0, costPrice = 12.0))
        invoice(s, "purchase", id, "صنف ب", 7.0)
        assertEquals("مفيش مخزّن، فالمعروض = ٧", 7.0, shown(s, id), 0.001)
    }

    @Test
    fun stored_ten_plus_purchase_five_minus_a_purchase_return_of_two_shows_thirteen() {
        val s = store()
        val id = s.saveItem(BackupStore.ItemDraft(name = "صنف ج", qty = 10.0, salePrice = 20.0, costPrice = 12.0))
        invoice(s, "purchase", id, "صنف ج", 5.0)
        invoice(s, "purchase_return", id, "صنف ج", 2.0)
        assertEquals("١٠ + ٥ − ٢", 13.0, shown(s, id), 0.001)
    }

    /** **مصدر تاني وقت العرض**: نفس الرقم لازم يطلع من الاستعلام المباشر، مش من عمود مخزّن. */
    @Test
    fun the_screen_number_equals_the_stored_plus_the_document_movement() {
        val s = store()
        val id = s.saveItem(BackupStore.ItemDraft(name = "صنف د", qty = 10.0, salePrice = 20.0, costPrice = 12.0))
        invoice(s, "purchase", id, "صنف د", 5.0)
        invoice(s, "sale_return", id, "صنف د", 1.0)
        val row = s.itemDetail(id)!!
        assertEquals("المخزّن + الحركة = المعروض", row.stored + row.deltaUsed, row.onHand, 0.001)
        // مرتجع بيع بيرجّع بضاعة للمخزن ⇒ بيزوّد: ١٠ + ٥ + ١ = ١٦ (اتأكدت من الكود مش من توقعي).
        assertEquals(16.0, row.onHand, 0.001)
        assertEquals("القايمة بتقول نفس رقم المستند", 16.0, shown(s, id), 0.001)
    }
}
