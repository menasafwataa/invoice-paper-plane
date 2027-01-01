package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * **سقف المرتجع لكل صنف مش لكل سطر** (عيب، ١ يناير ٢٠٢٧).
 *
 * الشاشة بتحسب مجموع المطلوب ومجموع الأصل **بالوحدة الأساسية لكل صنف**، وبعدها بتنادي
 * [ReturnShares.overCapLeftBase] مرة واحدة للصنف. الاختبار ده بيثبّت الحساب اللي الشاشة بتعمله:
 * أصل ١٠ + ٥ (سطرين) والمستخدم رفع السطرين لـ١٠ و١٠ ⇒ **٢٠ من ١٥** لازم يترفض.
 */
class ReturnCapPerProductTest {

    private fun base(qty: Double, factor: Double): Double = qty * (if (factor > 0) factor else 1.0)

    private fun asked(rows: List<Pair<Double, Double>>): Double = rows.sumOf { base(it.first, it.second) }

    @Test
    fun two_lines_of_the_same_product_cannot_pass_the_cap_together() {
        // الأصل: سطر ١٠ + سطر ٥ = ١٥ وحدة أساسية
        val orig = base(10.0, 1.0) + base(5.0, 1.0)
        // المرتجع: ١٠ + ١٠ = ٢٠ ⇒ لازم يترفض، والمتاح ١٥
        val over = ReturnShares.overCapLeftBase(
            origBase = orig, alreadyReturnedBase = 0.0,
            askedBase = asked(listOf(10.0 to 1.0, 10.0 to 1.0)), rowUnitFactor = 1.0,
        )
        assertEquals("المتاح لازم يكون ١٥", 15.0, over!!, 0.001)

        // ٨ + ٧ = ١٥ ⇒ في الحدود بالظبط
        assertNull(
            "١٥ من ١٥ لازم يعدّي",
            ReturnShares.overCapLeftBase(
                origBase = orig, alreadyReturnedBase = 0.0,
                askedBase = asked(listOf(8.0 to 1.0, 7.0 to 1.0)), rowUnitFactor = 1.0,
            ),
        )

        // فيه مرتجع سابق ٣ ⇒ المتاح ١٢: ٦+٧=١٣ يترفض والمتاح ١٢
        val over2 = ReturnShares.overCapLeftBase(
            origBase = orig, alreadyReturnedBase = 3.0,
            askedBase = asked(listOf(6.0 to 1.0, 7.0 to 1.0)), rowUnitFactor = 1.0,
        )
        assertEquals(12.0, over2!!, 0.001)
    }

    @Test
    fun units_are_added_in_the_base_unit_across_lines() {
        // الأصل: ٢ كرتونة × ١٢ = ٢٤ قطعة، والمرتجع ١٢ + ١٢ قطعة ⇒ في الحدود
        val orig = base(2.0, 12.0)
        assertNull(
            "٢٤ قطعة من ٢ كرتونة لازم يعدّي",
            ReturnShares.overCapLeftBase(
                origBase = orig, alreadyReturnedBase = 0.0,
                askedBase = asked(listOf(12.0 to 1.0, 12.0 to 1.0)), rowUnitFactor = 1.0,
            ),
        )
        // ١٢ + ١٣ = ٢٥ ⇒ يترفض، والمتاح ٢٤
        val over = ReturnShares.overCapLeftBase(
            origBase = orig, alreadyReturnedBase = 0.0,
            askedBase = asked(listOf(12.0 to 1.0, 13.0 to 1.0)), rowUnitFactor = 1.0,
        )
        assertEquals(24.0, over!!, 0.001)
        // والمتاح بيتحوّل لوحدة السطر: لو السطر بالكرتونة، المتاح ٢ كرتونة
        val inCartons = ReturnShares.overCapLeftBase(
            origBase = orig, alreadyReturnedBase = 0.0, askedBase = base(3.0, 12.0), rowUnitFactor = 12.0,
        )
        assertEquals("المتاح بالكرتونة", 2.0, inCartons!!, 0.001)
    }
}
