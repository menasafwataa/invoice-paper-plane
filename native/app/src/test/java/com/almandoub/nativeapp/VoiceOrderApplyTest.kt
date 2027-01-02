package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **بنود الأمر الصوتي بتروح لشاشة الفاتورة** (قرار مينا، ١ يناير ٢٠٢٧).
 *
 * اللي بيتحرس هنا:
 * - الكمية والسعر اللي المستخدم وافق عليهم هما اللي بيتحطوا في السطر بالحرف.
 * - السعر اللي ما اتقالش بيتحسب من سعر الصنف في البرنامج، والوحدة اللي اتقالت بتاخد معاملها.
 * - **مافيش فاتورة بتتحفظ من الكلام**: الشاشة بتتغير بس، والحفظ لسه بيد المستخدم.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class VoiceOrderApplyTest {

    init {
        EncryptedDb.forcePlainForTests = true
    }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun tea(store: BackupStore): String =
        store.saveItem(
            BackupStore.ItemDraft(
                name = "شاي العروسة",
                unit = "قطعة",
                salePrice = 10.0,
                costPrice = 6.0,
                qty = 100.0,
                unit2Name = "كرتونة",
                unit2Factor = 12.0,
                unit2Price = 110.0,
            ),
        )

    private fun invoice(store: BackupStore): NewInvoiceActivity =
        Robolectric.buildActivity(NewInvoiceActivity::class.java).setup().get()

    /** طلب زي اللي شاشة الصوت بتبعته ([VoiceOrderCodec.encode]). */
    private fun order(vararg lines: String, extra: String = ""): String =
        """{"lines":[${lines.joinToString(",")}]$extra}"""

    private fun line(id: String, name: String, qty: Double, price: Double? = null, unit: String? = null): String {
        val item = org.json.JSONObject()
        item.put("productId", id)
        item.put("name", name)
        item.put("qty", qty)
        if (price != null) item.put("price", price)
        if (unit != null) item.put("unit", unit)
        return item.toString()
    }

    @Test
    fun the_quantity_and_price_the_user_approved_are_what_land_on_the_line() {
        val store = store()
        val id = tea(store)
        val screen = invoice(store)

        screen.applyVoiceOrderForTest(order(line(id, "شاي العروسة", 3.0, 25.0)))

        val lines = screen.draftForTest().lines
        assertEquals("سطر واحد", 1, lines.size)
        assertEquals(3.0, lines[0].qty, 0.001)
        assertEquals("السعر اللي اتقال هو اللي في السطر", 25.0, lines[0].price, 0.001)
        assertEquals("مافيش فاتورة اتحفظت من الكلام", 0, store.countInvoices())
    }

    @Test
    fun a_line_without_a_price_takes_the_item_price_from_the_program() {
        val store = store()
        val id = tea(store)
        val screen = invoice(store)

        screen.applyVoiceOrderForTest(order(line(id, "شاي العروسة", 2.0)))

        val lines = screen.draftForTest().lines
        assertEquals(1, lines.size)
        assertEquals(2.0, lines[0].qty, 0.001)
        assertEquals("سعر الصنف من البرنامج", 10.0, lines[0].price, 0.001)
    }

    @Test
    fun a_spoken_unit_uses_its_own_factor_and_price() {
        val store = store()
        val id = tea(store)
        val screen = invoice(store)

        screen.applyVoiceOrderForTest(order(line(id, "شاي العروسة", 2.0, null, "كرتونة")))

        val lines = screen.draftForTest().lines
        assertEquals(1, lines.size)
        assertEquals("الكرتونة", lines[0].unit)
        assertEquals("معامل الكرتونة", 12.0, lines[0].unitFactor, 0.001)
        assertEquals("سعر الكرتونة مش سعر القطعة", 110.0, lines[0].price, 0.001)
    }

    @Test
    fun an_item_that_is_not_in_stock_adds_nothing_and_the_invoice_stays_empty() {
        val store = store()
        tea(store)
        val screen = invoice(store)

        screen.applyVoiceOrderForTest(order(line("صنف-مش-موجود", "شيبسي", 2.0)))

        assertTrue("مفيش سطر اتضاف", screen.draftForTest().lines.isEmpty())
        assertEquals(0, store.countInvoices())
    }

    @Test
    fun the_customer_and_the_payment_that_were_said_reach_the_invoice() {
        val store = store()
        val id = tea(store)
        val customer = store.saveParty(BackupStore.PartyDraft(name = "أحمد سيد", kind = "customer"))
        val screen = invoice(store)

        screen.applyVoiceOrderForTest(
            order(
                line(id, "شاي العروسة", 1.0),
                extra = ""","customerId":"$customer","customerName":"أحمد سيد","payment":"cash"""",
            ),
        )

        val draft = screen.draftForTest()
        assertEquals("العميل اتحدد", customer, draft.partyId)
        assertEquals("الدفع نقدي", "cash_sale", draft.type)
        assertEquals(1, draft.lines.size)
    }

    @Test
    fun a_broken_order_text_changes_nothing() {
        val store = store()
        tea(store)
        val screen = invoice(store)

        screen.applyVoiceOrderForTest("مش JSON")

        assertTrue(screen.draftForTest().lines.isEmpty())
        assertNull("ولا عميل ولا دفع اتغيروا", screen.draftForTest().partyId)
    }
}
