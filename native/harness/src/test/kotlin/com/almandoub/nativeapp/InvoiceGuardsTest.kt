package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** تحذيرات الفاتورة: بيع بأقل من التكلفة، وكمية أكبر من المتاح — القاعدة من الويب. */
class InvoiceGuardsTest {

    private fun line(
        name: String = "صنف",
        pid: String? = "p1",
        qty: Double = 1.0,
        factor: Double = 1.0,
        price: Double = 100.0,
        cost: Double? = 80.0,
        unit: String? = "حبة",
        gift: Boolean = false,
    ) = InvoiceGuards.Line(name, pid, qty, factor, price, cost, unit, gift)

    @Test
    fun `بيع بأقل من التكلفة بيتحذّر`() {
        val out = InvoiceGuards.belowCost(listOf(line(price = 70.0, cost = 80.0)), "cash_sale")
        assertEquals(1, out.size)
        assertEquals(70.0, out[0].price, 0.001)
        assertEquals(80.0, out[0].cost, 0.001)
    }

    @Test
    fun `سعر فوق التكلفة أو مساويها مش تحذير`() {
        assertTrue(InvoiceGuards.belowCost(listOf(line(price = 80.0, cost = 80.0)), "cash_sale").isEmpty())
        assertTrue(InvoiceGuards.belowCost(listOf(line(price = 90.0, cost = 80.0)), "cash_sale").isEmpty())
    }

    @Test
    fun `الهدية مش خسارة — سعرها صفر عن قصد`() {
        assertTrue(InvoiceGuards.belowCost(listOf(line(price = 0.0, cost = 80.0, gift = true)), "cash_sale").isEmpty())
    }

    @Test
    fun `سطر بلا تكلفة معروفة ما بيتحذّرش عليه`() {
        assertTrue(InvoiceGuards.belowCost(listOf(line(price = 10.0, cost = null)), "cash_sale").isEmpty())
        assertTrue(InvoiceGuards.belowCost(listOf(line(price = 10.0, cost = 0.0)), "cash_sale").isEmpty())
    }

    @Test
    fun `الشراء والمرتجع مالهمش تحذير بيع تحت التكلفة`() {
        assertTrue(InvoiceGuards.belowCost(listOf(line(price = 10.0, cost = 80.0)), "purchase").isEmpty())
        assertTrue(InvoiceGuards.belowCost(listOf(line(price = 10.0, cost = 80.0)), "sale_return").isEmpty())
    }

    @Test
    fun `الكمية أكبر من المتاح بالوحدة الصغرى`() {
        // كرتونة = ١٢ حبة، والمتاح ٢٠ حبة، والكمية ٢ كرتونة = ٢٤ > ٢٠.
        val out = InvoiceGuards.overAvailable(
            listOf(line(qty = 2.0, factor = 12.0, unit = "كرتونة")),
            mapOf("p1" to 20.0),
        )
        assertEquals(1, out.size)
        assertEquals(24.0, out[0].wanted, 0.001)
        assertEquals(20.0, out[0].available, 0.001)
        assertEquals("كرتونة", out[0].unit)
    }

    @Test
    fun `مجموع سطرين لنفس الصنف بيتحسب مع بعض`() {
        val out = InvoiceGuards.overAvailable(
            listOf(line(qty = 15.0), line(qty = 10.0)),
            mapOf("p1" to 20.0),
        )
        assertEquals(1, out.size)
        assertEquals(25.0, out[0].wanted, 0.001)
    }

    @Test
    fun `الكمية جوه المتاح مش تحذير`() {
        assertTrue(InvoiceGuards.overAvailable(listOf(line(qty = 20.0)), mapOf("p1" to 20.0)).isEmpty())
    }

    @Test
    fun `الصنف اللي متاحه مش معروف ما بيتحذّرش`() {
        assertTrue(InvoiceGuards.overAvailable(listOf(line(qty = 99.0)), emptyMap()).isEmpty())
    }

    @Test
    fun `جملة الشاشة بتقول الأسماء والأرقام`() {
        val t = InvoiceGuards.text(
            below = listOf(InvoiceGuards.BelowCost("شاي", 70.0, 80.0)),
            over = listOf(InvoiceGuards.OverAvailable("سكر", 24.0, 20.0, "كرتونة")),
        )
        assertTrue(t.contains("شاي"))
        assertTrue(t.contains("أقل من التكلفة"))
        assertTrue(t.contains("سكر"))
        assertTrue(t.contains("المتاح"))
        assertEquals("", InvoiceGuards.text(emptyList(), emptyList()))
    }
}
