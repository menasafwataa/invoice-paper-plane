package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **عروض الكميات على التليفون نفسه** (Robolectric، بنفس مسار `AndroidDb` اللي التطبيق بيستخدمه):
 * الشرائح السعرية، خصم السطر، والعروض — على قاعدة SQLCipher حقيقية زي جهاز مينا.
 *
 * الأرقام هنا هي أرقام مينا اللي في الطلب: ٥ ⇒ ١٠ · ١٢ ⇒ ٩ · ٦٠ ⇒ ٨ · ٩ ⇒ ١٠ · ١٠ ⇒ ٩.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class QtyOffersRobolectricTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun tieredItem(s: BackupStore): String = s.saveItem(
        BackupStore.ItemDraft(
            name = "سكر", unit = "قطعة", salePrice = 10.0, costPrice = 6.0, qty = 500.0,
            tiers = listOf(
                BackupStore.QtyTier(1.0, 10.0),
                BackupStore.QtyTier(10.0, 9.0),
                BackupStore.QtyTier(50.0, 8.0),
            ),
            offers = listOf(BackupStore.QtyOffer(10.0, "percent", 5.0)),
        )
    )

    @Test
    fun tiers_choose_the_price_by_quantity_on_the_device() {
        val s = store()
        val p = tieredItem(s)
        assertEquals(10.0, s.tierPrice(p, 5.0)!!, 0.0)
        assertEquals(9.0, s.tierPrice(p, 12.0)!!, 0.0)
        assertEquals(8.0, s.tierPrice(p, 60.0)!!, 0.0)
        assertEquals(10.0, s.tierPrice(p, 9.0)!!, 0.0)
        assertEquals(9.0, s.tierPrice(p, 10.0)!!, 0.0)
        assertNull(s.tierPrice(p, 0.5))
        // الشرائح بتتخزن مرتبة
        assertEquals(listOf(1.0, 10.0, 50.0), s.qtyTiers(p).map { it.minQty })
    }

    @Test
    fun a_line_discount_is_frozen_on_the_saved_invoice() {
        val s = store()
        val p = tieredItem(s)
        val pid = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "تاجر"))
        val price = s.tierLinePrice(p, 12.0, 1.0)!!
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale", partyId = pid, partyName = "تاجر", createdAt = "2026-12-30T10:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(
                        productId = p, productName = "سكر", unit = "قطعة", qty = 12.0, price = price,
                        discountKind = "percent", discountValue = 5.0, promoName = "10+ ⇒ 5٪",
                    ),
                ),
                paid = 102.6,
            )
        )
        // ١٢ × ٩ = ١٠٨، خصم ٥٪ = ٥٫٤ ⇒ ١٠٢٫٦٠
        val d = s.invoiceDetail(id)!!
        assertEquals(108.0, d.lines[0].grossOrTotal(), 0.0)
        assertEquals(5.4, d.lines[0].discountAmount, 0.0)
        assertEquals(102.6, d.total, 0.0)

        // تغيير الشرائح والعروض بعد الحفظ ما بيغيّرش الفاتورة
        s.updateItem(
            p,
            BackupStore.ItemDraft(
                name = "سكر", unit = "قطعة", salePrice = 10.0, costPrice = 6.0, qty = 500.0,
                tiers = listOf(BackupStore.QtyTier(1.0, 3.0)),
            ),
        )
        assertEquals(102.6, s.invoiceDetail(id)!!.total, 0.0)
    }

    @Test
    fun the_offer_and_the_tier_work_together_on_the_device() {
        val s = store()
        val p = tieredItem(s)
        // ١٢ قطعة ⇒ شريحة «من ١٠» بسعر ٩، وبعدها عرض ٥٪
        val price = s.tierLinePrice(p, 12.0, 1.0)!!
        assertEquals(9.0, price, 0.0)
        val applied = s.offerFor(p, 12.0, 1.0, price)!!
        assertEquals("percent", applied.discountKind)
        assertEquals(5.0, applied.discountValue, 0.0)
        // أقل من حد العرض: مفيش عرض، والسعر من الشريحة برضه
        assertNull(s.offerFor(p, 9.0, 1.0, s.tierLinePrice(p, 9.0, 1.0)!!))
        assertTrue(s.qtyOffers(p).isNotEmpty())
    }
}

/** إجمالي السطر قبل الخصم — للاختبار بس (الفاتورة المحفوظة فيها الإجمالي بعد الخصم). */
private fun BackupStore.Line.grossOrTotal(): Double = Money.round2(total + discountAmount)
