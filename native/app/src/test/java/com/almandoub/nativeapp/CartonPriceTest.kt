package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **سعر السطر لما الوحدة بتتغيّر — معادلة واحدة للاتجاهين.**
 *
 * السطر المالي في الـcore = `qty × price` من غير معامل، فالمعامل لازم يكون جوّه السعر.
 * الترتيب: قايمة سعر العميل × المعامل ← سعر الكرتونة المنشور ← سعر القطعة × المعامل.
 *
 * الأرقام دي من ملف مينا نفسه (٢٨ ديسمبر): ٦ أصناف عندها كرتونة، منهم ٢ من غير سعر كرتونة.
 * قبل الإصلاح كانوا بيتطبعوا بسعر القطعة (٣٣ و١٤ بدل ١٦٥٠ و٣٥٠)، والرجوع للقطعة كان بيسيب
 * سعر الكرتونة على السطر.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class CartonPriceTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun item(s: BackupStore, name: String, piece: Double, factor: Double, carton: Double) =
        s.saveItem(
            BackupStore.ItemDraft(
                name = name,
                unit = "قطعة",
                unit2Name = "كرتونة",
                unit2Factor = factor,
                unit2Price = carton,
                salePrice = piece,
                costPrice = piece / 2,
                qty = 10.0,
            )
        )

    /** «الحمد موتزاريلا ابيض ٢٠٠ جم»: كرتونة ×٥٠ بلا سعر كرتونة، قطعة ٣٣ ⇒ الكرتونة ١٦٥٠. */
    @Test
    fun a_carton_with_no_published_price_is_the_piece_price_times_the_factor() {
        val s = store()
        val p = item(s, "الحمد موتزاريلا ابيض ٢٠٠ جم", piece = 33.0, factor = 50.0, carton = 0.0)

        assertEquals(1650.0, s.lineStartPrice(null, p, 50.0)!!, 0.005)
        // والرجوع للقطعة بيرجّع سعر القطعة، مش سعر الكرتونة
        assertEquals(33.0, s.lineStartPrice(null, p, 1.0)!!, 0.005)
    }

    /** «كفتة طبق»: كرتونة ×٢٥ بلا سعر كرتونة، قطعة ١٤ ⇒ الكرتونة ٣٥٠. */
    @Test
    fun the_second_carton_without_a_price_is_also_the_piece_price_times_the_factor() {
        val s = store()
        val p = item(s, "كفتة طبق", piece = 14.0, factor = 25.0, carton = 0.0)

        assertEquals(350.0, s.lineStartPrice(null, p, 25.0)!!, 0.005)
        assertEquals(14.0, s.lineStartPrice(null, p, 1.0)!!, 0.005)
    }

    /** «الاصيل تشكيلة ٢ج»: كرتونة ×١٠ بسعر منشور ٢٠٠، قطعة ٢٠ ⇒ ذهابًا ٢٠٠ ورجوعًا ٢٠. */
    @Test
    fun a_published_carton_price_wins_and_coming_back_restores_the_piece_price() {
        val s = store()
        val p = item(s, "الاصيل تشكيلة ٢ج", piece = 20.0, factor = 10.0, carton = 200.0)

        assertEquals(200.0, s.lineStartPrice(null, p, 10.0)!!, 0.005)
        assertEquals(20.0, s.lineStartPrice(null, p, 1.0)!!, 0.005)
    }

    /** عميل عنده قايمة: سعر القايمة × المعامل بيغلب سعر الكرتونة المنشور. */
    @Test
    fun the_customers_list_price_beats_the_published_carton_price() {
        val s = store()
        val p = item(s, "الاصيل تشكيلة ٢ج", piece = 20.0, factor = 10.0, carton = 200.0)
        val listId = s.savePriceList("جملة")
        s.setListPrice(listId, p, 17.5)
        val customer = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "تاجر"))
        s.setPartyPriceList(customer, listId)

        // ١٧٫٥ × ١٠ = ١٧٥ — لا ٢٠٠ المنشورة ولا ٢٠٠ (٢٠ × ١٠)
        assertEquals(175.0, s.lineStartPrice(customer, p, 10.0)!!, 0.005)
        assertEquals(17.5, s.lineStartPrice(customer, p, 1.0)!!, 0.005)
    }
}
