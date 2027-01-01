package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream

/**
 * **استعلام سعر الصنف**: القايمة بتيجي من فواتير الشراء الفعلية، صفحة صفحة، وبزمن تحت نص ثانية
 * حتى على صنف عنده ٥٠٠ فاتورة شراء.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class PriceQueryTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()
    private val backup = RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")

    private fun purchase(s: BackupStore, itemId: String, partyId: String, partyName: String, day: Int, price: Double, qty: Double = 1.0): String =
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "purchase",
                partyId = partyId,
                partyName = partyName,
                createdAt = String.format("2026-11-%02dT10:00:00Z", day),
                lines = listOf(BackupStore.DraftLine(itemId, "صنف الأسعار", null, qty, price)),
                paid = 0.0,
            ),
        )

    @Test
    fun no_purchases_means_no_numbers() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف من غير شراء", salePrice = 5.0))
        assertNull("لازم يقول مفيش مشتريات، مش صفر", s.purchasePriceSummary(item))
        assertEquals(0, s.purchaseCount(item))
        assertEquals(0, s.purchasePricePage(item, 0, 20).size)
    }

    @Test
    fun five_hundred_purchases_are_paged_and_fast() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف الأسعار", salePrice = 10.0))
        val sup = s.saveParty(BackupStore.PartyDraft(kind = "supplier", name = "مورد الأسعار", phone = null, openingBalance = 0.0))
        val seedStart = System.currentTimeMillis()
        for (i in 1..500) {
            val day = (i % 28) + 1
            purchase(s, item, sup, "مورد الأسعار", day, 10.0 + i)
        }
        val seedMs = System.currentTimeMillis() - seedStart

        val t0 = System.nanoTime()
        val page1 = s.purchasePricePage(item, 0, 20)
        val ms1 = (System.nanoTime() - t0) / 1_000_000.0
        val t1 = System.nanoTime()
        val page2 = s.purchasePricePage(item, 20, 20)
        val ms2 = (System.nanoTime() - t1) / 1_000_000.0
        val t2 = System.nanoTime()
        val summary = s.purchasePriceSummary(item)
        val ms3 = (System.nanoTime() - t2) / 1_000_000.0

        println("== تجهيز ٥٠٠ فاتورة شراء: $seedMs مللي")
        println("== صفحة أولى (٢٠): %.1f مللي · صفحة تانية: %.1f مللي · الملخّص: %.1f مللي".format(ms1, ms2, ms3))
        println("== الملخّص: آخر ${Paper.money(summary!!.last)} · أقل ${Paper.money(summary.lowest)} · متوسط آخر ٣ ${Paper.money(summary.avgLast3)} · عدد ${summary.count}")

        assertEquals(20, page1.size)
        assertEquals(20, page2.size)
        assertEquals("الصفحتين لازم يكونوا مختلفين", 0, page1.map { it.invoiceId }.intersect(page2.map { it.invoiceId }.toSet()).size)
        assertEquals(500, summary.count)
        // **الأحدث الأول** (بتاريخ المستند): القايمة نازلة، وآخر سعر = أول سطر فيها.
        val dates = page1.map { it.date }
        assertEquals("القايمة مش مرتّبة بالأحدث", dates.sortedDescending(), dates)
        assertEquals("آخر سعر مش أول سطر في القايمة", page1.first().price, summary.last, 0.001)
        assertTrue("أول صفحة بطيئة: %.1f مللي".format(ms1), ms1 < 500.0)
        assertTrue("الملخّص بطيء: %.1f مللي".format(ms3), ms3 < 500.0)
    }

    /** على بيانات مينا الحقيقية: الصنف اللي عنده أكبر عدد مشتريات، والزمن عليه. */
    @Test
    fun real_data_worst_item_is_still_fast() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(backup).use { s.importBackup(it) }
        var bestId = ""
        var bestCount = 0
        var bestName = ""
        for (it in s.itemsPage(0, 5000, null)) {
            val c = s.purchaseCount(it.id)
            if (c > bestCount) { bestCount = c; bestId = it.id; bestName = it.name }
        }
        if (bestCount == 0) {
            println("== مفيش أي مشتريات في الملف")
            return
        }
        val t0 = System.nanoTime()
        val page = s.purchasePricePage(bestId, 0, 20)
        val ms = (System.nanoTime() - t0) / 1_000_000.0
        val summary = s.purchasePriceSummary(bestId)
        println("== أكتر صنف مشتريات: $bestName · $bestCount مرة · أول صفحة ${page.size} سطر في %.1f مللي".format(ms))
        println("== آخر ${Paper.money(summary!!.last)} · أقل ${Paper.money(summary.lowest)} · متوسط آخر ٣ ${Paper.money(summary.avgLast3)}")
        println("== أول سطر: ${page.firstOrNull()?.supplier} · ${page.firstOrNull()?.date} · ${page.firstOrNull()?.let { Paper.money(it.price) }}")
        assertNotNull(summary)
        assertTrue("الصفحة بطيئة على بياناته: %.1f مللي".format(ms), ms < 500.0)
    }
}
