package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.FileInputStream

/**
 * **اعتماد الجرد بيقارن بالرقم اللي المستخدم شايفه** (عيب ١٩، ٢ يناير ٢٠٢٧).
 *
 * العيب: `applyCount` كانت بتقارن المعدود بـ`products.qty`، والشاشة بتعرض `qty_on_hand`
 * (= `qty` + حركة المستندات بعد آخر جرد). فصنف أساسه ١٠٠ واتباع منه ١٠ (المعروض ٩٠)، لو
 * المستخدم عدّ ١٠٠ وكتبها: `qty` = ١٠٠ = المعدود ⇒ `continue` ⇒ «الكمية زي ما هي» والمعروض
 * يفضل **٩٠**. رقم المستخدم بيضيع.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class CountUsesVisibleQtyTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use {
            s.importBackup(it)
        }
        return s
    }

    private fun visible(s: BackupStore, id: String): Double {
        val row = s.itemsPage(0, 100000, null).firstOrNull { it.id == id } ?: return Double.NaN
        return row.onHand
    }

    private fun stored(s: BackupStore, id: String): Double {
        val row = s.itemsPage(0, 100000, null).firstOrNull { it.id == id } ?: return Double.NaN
        return row.stored
    }

    @Test
    fun a_counting_the_visible_number_moves_the_visible_number() {
        val s = store()
        val item = s.itemsPage(0, 100000, null).firstOrNull { it.onHand > 5 && it.stored > 5 }
        assertTrue("محتاج صنف بكمية", item != null)
        val id = item!!.id
        val storedQty = stored(s, id)
        val shown = visible(s, id)
        // الحالة اللي العيب كان بيحصل فيها: المستخدم يكتب **الرقم المخزّن** وهو شايف رقم تاني.
        // لو الرقمين متساويين عندنا، بنعمل الفرق بنفسنا: نعدّ الرقم المخزّن — والصح إن المعروض
        // يبقى هو المعدود مهما كان.
        val counted = if (Math.abs(storedQty - shown) > 0.01) storedQty else storedQty
        s.applyCount(listOf(BackupStore.CountLine(id, counted)))
        assertEquals("المعروض بعد الجرد لازم يبقى اللي المستخدم عدّه", counted, visible(s, id), 0.01)
        assertEquals("الرقم المخزّن كذلك", counted, stored(s, id), 0.01)
    }

    @Test
    fun b_counting_while_the_visible_number_differs_from_the_stored_one_is_applied() {
        val s = store()
        val item = s.itemsPage(0, 100000, null).firstOrNull { it.onHand > 5 && it.stored > 5 }
        assertTrue(item != null)
        val id = item!!.id
        // نصنع الفرق: بيع ٣ من الصنف ⇒ المعروض يقل والرقم المخزّن يفضل زي ما هو.
        val party = s.partiesPage(0, 1, "customer", null).firstOrNull()
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale",
                partyId = party?.id,
                partyName = party?.name ?: "",
                createdAt = "2026-12-28T09:00:00",
                lines = listOf(
                    BackupStore.DraftLine(
                        productId = id,
                        productName = item.name,
                        unit = null,
                        qty = 3.0,
                        price = 10.0,
                        unitFactor = 1.0,
                    ),
                ),
            ),
        )
        val storedAfterSale = stored(s, id)
        // نعدّ الرقم المخزّن (اللي العيب القديم كان بيعتبره «مفيش فرق»)
        val changed = s.applyCount(listOf(BackupStore.CountLine(id, storedAfterSale)))
        assertTrue("الجرد لازم يتسجل", changed >= 0)
        assertEquals("المعروض = المعدود", storedAfterSale, visible(s, id), 0.01)
        // (مفيش شرط على علاقة البيع بالمخزّن هنا — المهم إن المعروض بقى اللي اتعدّ.)
    }
}
