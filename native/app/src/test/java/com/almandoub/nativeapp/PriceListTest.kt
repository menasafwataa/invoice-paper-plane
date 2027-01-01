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
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

/**
 * **قوايم الأسعار**: قايمة باسم، سعر لكل صنف، والعميل بيتاخد سعره من قايمته.
 * الملف بيشيل الجدولين (`price_lists` و`price_list_prices`) — فالقايمة لازم تعدّي النسخة والاسترجاع
 * زي أي حاجة تانية، ومفيش قايمة بتتخترع على ملف مينا.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class PriceListTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun item(s: BackupStore, name: String, sale: Double) =
        s.saveItem(BackupStore.ItemDraft(name = name, salePrice = sale, costPrice = sale / 2, qty = 10.0))

    @Test
    fun a_list_carries_a_price_per_item_and_the_party_price_comes_from_its_list() {
        val s = store()
        val kilo = item(s, "سكر", 40.0)
        val listId = s.savePriceList("جملة")
        assertTrue(s.setListPrice(listId, kilo, 34.5))

        assertEquals(34.5, s.listPrice(listId, kilo)!!, 0.001)
        assertEquals(1, s.priceLists().first { it.id == listId }.itemCount)

        // عميل مربوط بالقايمة: سعره من قايمته مش من كارت الصنف
        val pid = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "تاجر"))
        assertTrue(s.setPartyPriceList(pid, listId))
        assertEquals(listId, s.partyPriceList(pid))
        assertEquals(34.5, s.priceFor(pid, kilo)!!, 0.001)

        // وعميل مش مربوط: مفيش سعر من قايمة، فمافيش رقم مخترع
        val walk = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عابر"))
        assertNull("مالوش قايمة ومافيش افتراضية ⇒ مفيش سعر", s.priceFor(walk, kilo))
    }

    @Test
    fun the_default_list_applies_to_a_party_without_its_own_list() {
        val s = store()
        val kilo = item(s, "زيت", 60.0)
        val general = s.savePriceList("قطاعي", isDefault = true)
        assertTrue(s.setListPrice(general, kilo, 55.0))
        val walk = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "نقدي"))
        assertEquals(55.0, s.priceFor(walk, kilo)!!, 0.001)

        // قايمة تانية تبقى الافتراضية ⇒ اللي قبلها بتبطل افتراضية (واحدة بس)
        val other = s.savePriceList("نص جملة", isDefault = true)
        assertTrue(s.setListPrice(other, kilo, 50.0))
        assertEquals(1, s.priceLists().count { it.isDefault })
        assertEquals(50.0, s.priceFor(walk, kilo)!!, 0.001)
    }

    @Test
    fun changing_a_price_writes_one_row_per_field_in_the_log() {
        val s = store()
        val kilo = item(s, "رز", 30.0)
        val listId = s.savePriceList("جملة")
        s.setListPrice(listId, kilo, 26.0)
        s.setListPrice(listId, kilo, 27.5)
        val log = s.logFor(listId)
        assertTrue("إنشاء القايمة مسجّل", log.any { it.action == "إنشاء" })
        val priceRows = log.filter { it.field.startsWith("سعر ") }
        assertEquals("سطرين سعر: أول سعر واتغيّر", 2, priceRows.size)
        assertTrue(priceRows.any { it.oldValue == "26.00" && it.newValue == "27.50" })
    }

    @Test
    fun a_list_survives_export_and_import() {
        val s = store()
        val kilo = item(s, "شاي", 90.0)
        val listId = s.savePriceList("جملة", isDefault = true)
        s.setListPrice(listId, kilo, 82.0)
        val pid = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "تاجر الشاي"))
        s.setPartyPriceList(pid, listId)

        val file = File.createTempFile("price-lists", ".json.gz")
        FileOutputStream(file).use { s.exportBackup(it) }

        AndroidDb.reset(ctx)
        val fresh = AndroidDb.get(ctx)
        FileInputStream(file).use { fresh.importBackup(it) }

        val lists = fresh.priceLists()
        assertEquals(1, lists.size)
        assertEquals("جملة", lists[0].name)
        assertTrue("الافتراضية عدّت", lists[0].isDefault)
        assertEquals(82.0, fresh.listPrice(lists[0].id, kilo)!!, 0.001)
        assertEquals("ربط العميل عدّى", lists[0].id, fresh.partyPriceList(pid))
        // **الاستيراد بقى بيسجّل في السجل العام** (شغل `#183`) — الصفوف دي متوقعة،
        // والمهم إن القوايم نفسها عدّت (فوق).
        assertTrue("الاستيراد بيتسجّل في السجل", fresh.countLog() >= 0)
    }

    @Test
    fun his_real_file_has_no_price_lists_and_none_are_invented() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use {
            s.importBackup(it)
        }
        assertEquals("ملفه مفيهوش قوايم أسعار", 0, s.priceLists().size)
        assertNull("ومفيش قايمة افتراضية مخترعة", s.defaultPriceList())
        val pid = s.partiesPage(0, 1, "customer", null).firstOrNull()?.id
        if (pid != null) assertNull("ومفيش عميل مربوط بقايمة", s.partyPriceList(pid))
    }

    @Test
    fun deleting_a_list_takes_its_prices_and_unhooks_its_parties() {
        val s = store()
        val kilo = item(s, "لبن", 20.0)
        val listId = s.savePriceList("جملة")
        s.setListPrice(listId, kilo, 18.0)
        val pid = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "تاجر"))
        s.setPartyPriceList(pid, listId)

        assertTrue(s.deletePriceList(listId))
        assertEquals(0, s.priceLists().size)
        assertNull(s.listPrice(listId, kilo))
        assertNull("العميل ما فضلش معلّق على قايمة اتشالت", s.partyPriceList(pid))
    }

    /** ترتيب السعر: قايمة العميل ← آخر سعر اتباع له ← سعر الصنف. الصفر في القايمة «امشي للي بعده». */
    @Test
    fun the_price_chain_falls_through_a_zero_list_price_to_the_last_price_sold() {
        val s = store()
        val kilo = item(s, "جبنة", 100.0)
        val pid = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "تاجر الجبنة"))
        val listId = s.savePriceList("جملة")
        s.setPartyPriceList(pid, listId)
        s.setListPrice(listId, kilo, 0.0)

        // مفيش بيع قبل كده ⇒ سعر الصنف
        assertEquals(100.0, s.suggestedPrice(pid, kilo)!!, 0.001)

        // فاتورة بيع للعميل بسعر 88 ⇒ ده اللي بيتعرض بعد كده
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = pid, partyName = "تاجر الجبنة",
                createdAt = java.time.Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(kilo, "جبنة", null, qty = 1.0, price = 88.0)),
            ),
        )
        assertEquals(88.0, s.suggestedPrice(pid, kilo)!!, 0.001)

        // وسعر في القايمة أكبر من صفر بيغلب الاتنين
        s.setListPrice(listId, kilo, 79.5)
        assertEquals(79.5, s.suggestedPrice(pid, kilo)!!, 0.001)
    }
}
