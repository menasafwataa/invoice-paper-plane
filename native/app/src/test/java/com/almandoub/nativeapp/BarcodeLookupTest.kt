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
 * **المسح بالباركود**: اللي بيتقرا من الكاميرا لازم يلاقي الصنف الصح — باركود الصنف الأول،
 * وبعده الكود القديم (أصناف كتير اتسجل باركودها في خانة الكود قبل ما تبقى فيه خانة باركود).
 *
 * وباركود واحد لصنف واحد: لو اتنين ليهم نفس الباركود، الاختبار بيتأكد إن الشاشة بتعرف إن فيه
 * أكتر من مطابقة بدل ما تختار بالسكوت.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class BarcodeLookupTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun item(s: BackupStore, name: String, code: String? = null, barcode: String? = null, price: Double = 10.0): String =
        s.saveItem(BackupStore.ItemDraft(name = name, code = code, barcode = barcode, unit = "قطعة", salePrice = price, qty = 5.0))

    @Test
    fun the_scanned_barcode_finds_the_item_with_its_price_and_unit() {
        val s = store()
        val tea = item(s, "شاي العروسة ٢٥٠ جم", code = "A-12", barcode = "6221031001234", price = 45.0)
        item(s, "سكر ناعم", code = "B-2", barcode = "6221031009999", price = 30.0)

        val hit = s.byBarcode("6221031001234")
        assertEquals(tea, hit?.id)
        assertEquals("شاي العروسة ٢٥٠ جم", hit?.name)
        assertEquals("قطعة", hit?.unit)
        assertEquals(45.0, hit?.salePrice ?: 0.0, 0.001)
        assertEquals("صنف واحد بالباركود ده", 1, hit?.matches)
    }

    @Test
    fun spaces_around_the_scanned_code_do_not_break_the_lookup() {
        val s = store()
        val id = item(s, "مكرونة", barcode = "100200300")
        assertEquals(id, s.byBarcode("  100200300 \n")?.id)
    }

    @Test
    fun an_item_whose_barcode_was_saved_in_the_old_code_field_is_still_found() {
        val s = store()
        // زي الأصناف اللي اتسجلت قبل ما يبقى فيه خانة باركود: الباركود في «الكود».
        val id = item(s, "جبنة رومي", code = "200400600")
        assertEquals(id, s.byBarcode("200400600")?.id)
    }

    @Test
    fun the_barcode_column_wins_over_the_code_column() {
        val s = store()
        val byCode = item(s, "صنف بكود", code = "555111")
        val byBarcode = item(s, "صنف بباركود", barcode = "555111")
        assertEquals(byBarcode, s.byBarcode("555111")?.id)
        assertTrue(byCode != byBarcode)
    }

    @Test
    fun two_items_with_the_same_barcode_are_reported_as_more_than_one_match() {
        val s = store()
        item(s, "نسخة أولى", barcode = "777888999")
        item(s, "نسخة تانية", barcode = "777888999")
        assertEquals(2, s.byBarcode("777888999")?.matches)
    }

    @Test
    fun a_scanned_code_with_different_letter_case_is_still_found() {
        val s = store()
        val id = item(s, "صنف بحروف", barcode = "abc-123")
        assertEquals(id, s.byBarcode("ABC-123")?.id)
    }

    @Test
    fun an_unknown_barcode_returns_nothing_instead_of_a_wrong_item() {
        val s = store()
        item(s, "شاي", barcode = "6221031001234")
        assertNull(s.byBarcode("0000000000000"))
        assertNull(s.byBarcode(""))
        assertNull(s.byBarcode("   "))
    }

    @Test
    fun the_barcode_survives_an_edit_and_the_old_one_stops_matching() {
        val s = store()
        val id = item(s, "لبن", barcode = "301")
        s.updateItem(
            id,
            BackupStore.ItemDraft(name = "لبن", barcode = "302", unit = "قطعة", salePrice = 12.0, qty = 5.0),
        )
        assertNull("الباركود القديم ما بقاش يلاقيه", s.byBarcode("301"))
        assertEquals(id, s.byBarcode("302")?.id)
        assertEquals("302", s.itemDetail(id)?.barcode)
    }

    @Test
    fun the_duplicate_check_names_the_item_that_already_has_the_barcode() {
        val s = store()
        val first = item(s, "عصير مانجا", barcode = "909")
        assertEquals("عصير مانجا", s.barcodeOwner("909"))
        // نفس الصنف مش تكرار مع نفسه وقت التعديل
        assertNull(s.barcodeOwner("909", first))
        assertNull(s.barcodeOwner("", first))
    }

    @Test
    fun the_label_prints_the_new_barcode_and_falls_back_to_the_code_when_it_is_empty() {
        val s = store()
        val withBarcode = item(s, "صنف بباركود", code = "K-1", barcode = "6221031001234")
        val withCodeOnly = item(s, "صنف بكود بس", code = "K-2")
        assertEquals("6221031001234", s.barcodeFor(withBarcode))
        assertEquals("K-2", s.barcodeFor(withCodeOnly))

        val html = Label.html("صنف بباركود", 45.0, s.barcodeFor(withBarcode), Label.size("40x30"))
        assertTrue("الرقم مطبوع تحت الباركود", html.contains("6221031001234"))
        assertTrue("البارات مطبوعة", html.contains("class=\"bars\""))
    }

    @Test
    fun searching_the_item_list_finds_the_item_by_its_barcode() {
        val s = store()
        val id = item(s, "زيت عافية", barcode = "6224001234567")
        assertEquals(id, s.itemsPage(0, 10, "6224001234567").firstOrNull()?.id)
    }
}
