package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * **جملة الطلب المصري** (٢ يناير ٢٠٢٧): الأمثلة اللي مينا قالها بالحرف + أرقام مكتوبة.
 * قراءة نص بس — مفيش أندرويد ولا شبكة هنا.
 */
class VoiceOrderParserTest {

    @Test
    fun twenty_cartons_of_molokhia_at_120() {
        val p = VoiceOrderParser.parse("عشرين كرتونة ملوخية بسعر مية وعشرين")
        assertEquals(20.0, p.qty!!, 0.001)
        assertEquals(120.0, p.price!!, 0.001)
        assertEquals("ملوخية", p.product)
    }

    @Test
    fun add_three_oil_at_five() {
        val p = VoiceOrderParser.parse("ضيف تلاتة زيت وسعرهم خمسة")
        assertEquals(3.0, p.qty!!, 0.001)
        assertEquals(5.0, p.price!!, 0.001)
        assertEquals("زيت", p.product)
    }

    @Test
    fun digits_are_understood() {
        val p = VoiceOrderParser.parse("5 زيت بسعر 30")
        assertEquals(5.0, p.qty!!, 0.001)
        assertEquals(30.0, p.price!!, 0.001)
        assertEquals("زيت", p.product)
    }

    @Test
    fun two_bags_of_sugar_at_45() {
        val p = VoiceOrderParser.parse("اتنين كيس سكر بسعر 45")
        assertEquals(2.0, p.qty!!, 0.001)
        assertEquals(45.0, p.price!!, 0.001)
        assertEquals("سكر", p.product)
    }

    @Test
    fun hundred_and_twenty_is_one_number() {
        assertEquals(120.0, VoiceOrderParser.number("مية وعشرين")!!, 0.001)
        assertEquals(1200.0, VoiceOrderParser.number("ألف وميتين")!!, 0.001)
        assertEquals(0.5, VoiceOrderParser.number("نص")!!, 0.001)
    }

    @Test
    fun unknown_price_stays_null() {
        val p = VoiceOrderParser.parse("عشرين كرتونة ملوخية")
        assertEquals(20.0, p.qty!!, 0.001)
        assertNull("مفيش سعر في الجملة", p.price)
        assertEquals("ملوخية", p.product)
    }
}
