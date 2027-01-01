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
 * **كارت الصنف: العدد الحقيقي للحركات، والمعروض منها بسقف الشاشة.**
 *
 * `itemDetail` بيجيب آخر **٤٠٠** سطر للصنف (`LIMIT 400`)، والشاشة كانت بتكتب العدد من
 * المعروض وتحتها سطر بيقول «مجموع السطور يساوي الحركة اللي فوق» — وده مش صحيح لصنف حركته
 * أطول من ٤٠٠ سطر. في ملف مينا: ٣٥ صنف فوق ٤٠٠ سطر، وواحد منهم («ماجستيك الذهبي ٢٠ ج»،
 * ٤٧٦ سطر، مش متجرد) كان بيظهر بفرق قطعة.
 *
 * التست بيقيس: العدد الكلي من غير سقف = ٤٥٠، والمعروض = ٤٠٠.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ItemMovementCountTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    @Test
    fun a_busy_item_counts_every_unapplied_line_and_shows_the_newest_400() {
        val s = store()
        val pid = s.saveItem(
            BackupStore.ItemDraft(name = "ماجستيك الذهبي ٢٠ ج", salePrice = 20.0, costPrice = 10.0, qty = 0.0)
        )
        val customer = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل الحركة"))
        val lines = (1..450).map {
            BackupStore.DraftLine(pid, "ماجستيك الذهبي ٢٠ ج", null, qty = 1.0, price = 20.0)
        }
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale",
                partyId = customer,
                partyName = "عميل الحركة",
                createdAt = Instant.now().toString(),
                lines = lines,
            )
        )

        val d = s.itemDetail(pid)!!
        assertEquals("كل الحركات اللي بتدخل في الرصيد", 450, d.unappliedCount)
        assertEquals("المعروض على الشاشة بسقف ٤٠٠", 400, d.movements.size)
        assertEquals("كل المعروض غير مطبّق", 400, d.movements.count { !it.alreadyApplied })
        // والرقم اللي فوق (حركة المستندات) بيغطي الـ٤٥٠ كلهم، مش الـ٤٠٠
        assertEquals(-450.0, d.deltaUsed, 0.005)
        assertEquals(-450.0, d.onHand, 0.005)
    }

    /** صنف حركته قصيرة: العدد الكلي = المعروض، فمفيش سطر «معروض X من أصل Y». */
    @Test
    fun a_short_item_shows_the_same_number_in_both_places() {
        val s = store()
        val pid = s.saveItem(
            BackupStore.ItemDraft(name = "صنف قليل الحركة", salePrice = 10.0, costPrice = 5.0, qty = 0.0)
        )
        val customer = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل تاني"))
        val lines = (1..5).map {
            BackupStore.DraftLine(pid, "صنف قليل الحركة", null, qty = 2.0, price = 10.0)
        }
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale",
                partyId = customer,
                partyName = "عميل تاني",
                createdAt = Instant.now().toString(),
                lines = lines,
            )
        )

        val d = s.itemDetail(pid)!!
        assertEquals(5, d.unappliedCount)
        assertEquals(5, d.movements.size)
        assertEquals(-10.0, d.deltaUsed, 0.005)
    }
}
