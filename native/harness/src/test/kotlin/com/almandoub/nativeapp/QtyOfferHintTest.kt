package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * **سطر التشجيع تحت السطر** (ob-95): «ضيف ٣ قطع واستفد بخصم ٥٪» — أقرب عرض واحد بس،
 * وبالوحدة اللي المستخدم بيكتب بيها، ومش بيظهر لما الكمية عدّت أول عرض.
 */
class QtyOfferHintTest {

    private val offers = listOf(
        QtyOffers.Offer(minQty = 10.0, kind = "percent", value = 5.0),
        QtyOffers.Offer(minQty = 20.0, kind = "bonus", value = 2.0),
    )

    @Test
    fun below_the_first_offer_it_says_how_many_more() {
        assertEquals("ضيف 7 واستفد بـخصم 5٪", QtyOffers.hint(offers, baseQty = 3.0, factor = 1.0))
    }

    @Test
    fun it_speaks_in_the_unit_the_user_types() {
        // ٣ كراتين × ١٠ = ٣٠ وحدة صغرى، والعرض الجاي على ٤٠ ⇒ باقي **١ كرتونة** مش ١٠ وحدات.
        val withBig = offers + QtyOffers.Offer(minQty = 40.0, kind = "percent", value = 5.0)
        assertEquals("ضيف 1 واستفد بـخصم 5٪", QtyOffers.hint(withBig, baseQty = 30.0, factor = 10.0))
    }

    @Test
    fun once_the_first_offer_is_passed_it_moves_to_the_next_one() {
        // ١٢ عدّى أول عرض (١٠) — فالتشجيع يبقى على العرض اللي بعده (٢٠ هدية ٢)، وأقرب واحد بس.
        assertEquals("ضيف 8 واستفد بـ2 هدية", QtyOffers.hint(offers, baseQty = 12.0, factor = 1.0))
    }

    @Test
    fun no_offers_and_zero_qty_say_nothing() {
        assertNull(QtyOffers.hint(emptyList(), baseQty = 5.0, factor = 1.0))
        assertNull(QtyOffers.hint(offers, baseQty = 0.0, factor = 1.0))
    }
}
