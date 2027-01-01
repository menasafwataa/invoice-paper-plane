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
import java.time.Instant

/**
 * **مستويات الوحدة الأربعة**: كرتونة ← شدة ← باكت ← حبة.
 *
 * كل مستوى بيمسك المعامل اللي تحته (١٢ شدة في الكرتونة، ١٠ باكت في الشدة، ٢٠ حبة في
 * الباكت)، والبرنامج بيضربهم في بعض: الكرتونة = ٢٤٠٠ حبة. سطر الفاتورة بيختار أي مستوى،
 * والمعامل المتراكم هو اللي بيتخزّن على البند — فالمخزون والكمية الصغرى والإجمالي صح.
 *
 * والأهم: **الصنف اللي عنده مستويين بس بيفضل شغال بالحرف زي قبل كده** — صفّه ما بيتغيّرش.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class UnitLevelsTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    /** حبة ← باكت ٢٠ ← شدة ١٠ باكت ← كرتونة ١٢ شدة (٢٤٠٠ حبة في الكرتونة). */
    private fun fourLevels(s: BackupStore, stored: Double = 10000.0, cartonPrice: Double = 0.0): String =
        s.saveItem(
            BackupStore.ItemDraft(
                name = "صنف أربع مستويات",
                unit = "حبة",
                unit2Name = "باكت", unit2Factor = 20.0,
                unit3Name = "شدة", unit3Factor = 10.0,
                unit4Name = "كرتونة", unit4Factor = 12.0, unit4Price = cartonPrice,
                salePrice = 1.0,
                costPrice = 0.5,
                qty = stored,
            )
        )

    private fun sell(
        s: BackupStore,
        productId: String,
        unit: String,
        qty: Double,
        price: Double,
        factor: Double,
        type: String = "cash_sale",
    ): String = s.saveInvoice(
        BackupStore.InvoiceDraft(
            type = type,
            partyId = null,
            partyName = "",
            createdAt = Instant.now().toString(),
            lines = listOf(
                BackupStore.DraftLine(
                    productId = productId,
                    productName = "صنف أربع مستويات",
                    unit = unit,
                    qty = qty,
                    price = price,
                    unitFactor = factor,
                )
            ),
        )
    )

    private fun onHand(s: BackupStore, id: String): Double =
        s.itemsPage(0, 500, null).first { it.id == id }.onHand

    /** السلسلة بتتراكم: ٢٠ ← ٢٠٠ ← ٢٤٠٠ (مش معامل واحد للكل). */
    @Test
    fun the_four_levels_chain_their_factors_to_the_smallest_unit() {
        val s = store()
        val id = fourLevels(s)
        val levels = s.units(id)

        assertEquals("أربع مستويات", listOf(1, 2, 3, 4), levels.map { it.level })
        assertEquals(listOf("حبة", "باكت", "شدة", "كرتونة"), levels.map { it.name })
        assertEquals(listOf(1.0, 20.0, 200.0, 2400.0), levels.map { it.factor })
    }

    /** البيع بكل مستوى: الإجمالي على الوحدة المختارة، والمخزون على الوحدة الصغرى. */
    @Test
    fun selling_at_every_level_moves_the_smallest_unit_correctly() {
        val s = store()
        val id = fourLevels(s, stored = 10000.0)

        // ٢ كرتونة × ١٢٠٠ = ٢٤٠٠ إجمالي، ومخزون ٢ × ٢٤٠٠ = ٤٨٠٠ حبة
        val carton = sell(s, id, "كرتونة", qty = 2.0, price = 1200.0, factor = 2400.0)
        // ٣ شدة × ١٠٠ = ٣٠٠، ومخزون ٣ × ٢٠٠ = ٦٠٠ حبة
        val shadda = sell(s, id, "شدة", qty = 3.0, price = 100.0, factor = 200.0)
        // ٤ باكت × ١٢ = ٤٨، ومخزون ٤ × ٢٠ = ٨٠ حبة
        val packet = sell(s, id, "باكت", qty = 4.0, price = 12.0, factor = 20.0)
        // ٧ حبة × ١ = ٧، ومخزون ٧
        val piece = sell(s, id, "حبة", qty = 7.0, price = 1.0, factor = 1.0)

        assertEquals(2400.0, s.invoiceDetail(carton)!!.total, 0.005)
        assertEquals(300.0, s.invoiceDetail(shadda)!!.total, 0.005)
        assertEquals(48.0, s.invoiceDetail(packet)!!.total, 0.005)
        assertEquals(7.0, s.invoiceDetail(piece)!!.total, 0.005)

        // **المعامل المتراكم اتخزن على البند** (مش اسم الوحدة بس)
        assertEquals(2400.0, s.invoiceDetail(carton)!!.lines[0].unitFactor, 0.0001)
        assertEquals(200.0, s.invoiceDetail(shadda)!!.lines[0].unitFactor, 0.0001)
        assertEquals(20.0, s.invoiceDetail(packet)!!.lines[0].unitFactor, 0.0001)
        assertEquals(1.0, s.invoiceDetail(piece)!!.lines[0].unitFactor, 0.0001)
        assertEquals("كرتونة", s.invoiceDetail(carton)!!.lines[0].unit)

        // المخزون: ١٠٠٠٠ − (٤٨٠٠ + ٦٠٠ + ٨٠ + ٧) = ٤٥١٣ حبة
        assertEquals(4513.0, onHand(s, id), 0.005)
    }

    /** الشراء بالكرتونة بيزيد المخزون بالوحدة الصغرى، والمرتجع بيرجّعه. */
    @Test
    fun a_purchase_in_cartons_adds_the_smallest_unit_and_a_return_takes_it_back() {
        val s = store()
        val id = fourLevels(s, stored = 0.0)
        sell(s, id, "كرتونة", qty = 1.0, price = 1200.0, factor = 2400.0, type = "purchase")
        assertEquals(2400.0, onHand(s, id), 0.005)
        sell(s, id, "شدة", qty = 2.0, price = 100.0, factor = 200.0, type = "purchase_return")
        assertEquals(2000.0, onHand(s, id), 0.005)
    }

    /** سعر كل مستوى منشور بيغلب، واللي مالوش سعر بيتحسب من سعر الوحدة الصغرى × المعامل. */
    @Test
    fun each_level_starts_with_its_own_price_and_falls_back_to_the_smallest() {
        val s = store()
        val id = fourLevels(s, cartonPrice = 1150.0)

        assertEquals("سعر الكرتونة المنشور", 1150.0, s.lineStartPrice(null, id, 2400.0)!!, 0.005)
        // الشدة/الباكت مالهمش سعر ⇒ سعر الحبة × المعامل
        assertEquals(200.0, s.lineStartPrice(null, id, 200.0)!!, 0.005)
        assertEquals(20.0, s.lineStartPrice(null, id, 20.0)!!, 0.005)
        assertEquals(1.0, s.lineStartPrice(null, id, 1.0)!!, 0.005)
    }

    /** **البيانات القديمة**: صنف بمستويين بس بيفضل مستويين، ومفيش مستوى تالت يتخترع له. */
    @Test
    fun an_item_with_two_levels_stays_two_levels_and_its_row_is_untouched() {
        val s = store()
        val id = s.saveItem(
            BackupStore.ItemDraft(
                name = "صنف قديم كرتونة",
                unit = "قطعة",
                unit2Name = "كرتونة", unit2Factor = 12.0, unit2Price = 240.0,
                salePrice = 20.0, costPrice = 10.0, qty = 48.0,
            )
        )
        val levels = s.units(id)
        assertEquals(2, levels.size)
        assertEquals(listOf(1.0, 12.0), levels.map { it.factor })
        assertEquals(240.0, levels[1].price, 0.0001)

        val d = s.itemDetail(id)!!
        assertNull("مفيش مستوى تالت", d.unit3Name)
        assertEquals(0.0, d.unit3Factor, 0.0001)
        assertNull("مفيش مستوى رابع", d.unit4Name)
        assertEquals(12.0, d.unit2Factor, 0.0001)
        assertEquals("معامل الكرتونة زي ما هو", 240.0, s.lineStartPrice(null, id, 12.0)!!, 0.005)

        // البيع بالكرتونة زي قبل كده بالحرف: ٢ × ٢٤٠ = ٤٨٠، ومخزون ٢٤ قطعة
        sell(s, id, "كرتونة", qty = 2.0, price = 240.0, factor = 12.0)
        assertEquals(24.0, onHand(s, id), 0.005)
    }

    /** السلسلة متواصلة: مستوى تالت بلا اسم بيقفل الرابع (مفيش كرتونة من غير شدة). */
    @Test
    fun a_broken_chain_stops_at_the_last_complete_level() {
        val s = store()
        val id = s.saveItem(
            BackupStore.ItemDraft(
                name = "صنف سلسلة مقطوعة",
                unit = "حبة",
                unit2Name = "باكت", unit2Factor = 20.0,
                unit3Name = null, unit3Factor = 0.0,
                unit4Name = "كرتونة", unit4Factor = 12.0,
                salePrice = 1.0, qty = 0.0,
            )
        )
        assertEquals(listOf("حبة", "باكت"), s.units(id).map { it.name })
    }

    /** تعديل صنف لمستوى رابع بيسجّل الحركة، والصنف بيرجع بنفس الأرقام. */
    @Test
    fun editing_an_item_to_four_levels_keeps_its_numbers() {
        val s = store()
        val id = s.saveItem(
            BackupStore.ItemDraft(name = "صنف بيتطوّر", unit = "حبة", salePrice = 1.0, qty = 500.0)
        )
        assertEquals(1, s.units(id).size)
        s.updateItem(
            id,
            BackupStore.ItemDraft(
                name = "صنف بيتطوّر",
                unit = "حبة",
                unit2Name = "باكت", unit2Factor = 20.0,
                unit3Name = "شدة", unit3Factor = 10.0,
                unit4Name = "كرتونة", unit4Factor = 12.0, unit4Price = 1100.0,
                salePrice = 1.0, qty = 500.0,
            ),
        )
        val d = s.itemDetail(id)!!
        assertEquals(4, s.units(id).size)
        assertEquals(12.0, d.unit4Factor, 0.0001)
        assertEquals("الكمية المخزّنة ما اتغيّرتش", 500.0, d.stored, 0.0001)
        assertTrue(s.units(id).last().factor == 2400.0)
    }
}
