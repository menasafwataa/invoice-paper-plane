package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **قايمة العملات** (قرار مينا ٢ يناير ٢٠٢٧): ١٨ عملة، الافتراضي جنيه مصري، والاختصار هو اللي
 * بيتحفظ ويتعرض. **مفيش تحويل عملات**: القايمة أسماء واختصارات بس.
 */
class CurrenciesTest {

    @Test
    fun a_there_are_eighteen_currencies_in_menas_order() {
        assertEquals(18, Currencies.ALL.size)
        assertEquals("EGP", Currencies.ALL.first().code)
        assertEquals("جنيه مصري", Currencies.ALL.first().name)
        assertEquals("GBP", Currencies.ALL.last().code)
        assertEquals(
            listOf(
                "EGP", "SAR", "AED", "KWD", "QAR", "BHD", "OMR", "JOD", "LBP",
                "IQD", "SDG", "LYD", "TND", "DZD", "MAD", "USD", "EUR", "GBP",
            ),
            Currencies.ALL.map { it.code },
        )
    }

    @Test
    fun b_the_default_is_the_egyptian_pound() {
        assertEquals("EGP", Currencies.DEFAULT.code)
        assertEquals("جنيه مصري (EGP)", Currencies.DEFAULT.label)
    }

    @Test
    fun c_every_code_is_unique_and_uppercase() {
        val codes = Currencies.ALL.map { it.code }
        assertEquals("فيه اختصار مكرر", codes.size, codes.toSet().size)
        for (c in codes) {
            assertTrue("الاختصار $c مش بحروف كبيرة", c == c.uppercase())
            assertEquals("الاختصار $c مش ٣ حروف", 3, c.length)
        }
    }

    @Test
    fun d_the_old_symbol_stays_until_the_user_picks_from_the_list() {
        // الرمز القديم «ج.م» بيفضل زي ما هو — مفيش تغيير صامت لرمز حد.
        assertEquals("ج.م", Currencies.storedCode("ج.م"))
        assertEquals("ج.م", Currencies.labelFor("ج.م"))
        assertNull(Currencies.byCode("ج.م"))
        // والاختصار الجديد بيتقري عادي.
        assertEquals("ريال سعودي (SAR)", Currencies.labelFor("sar"))
        assertEquals("EGP", Currencies.storedCode(null))
        assertEquals("EGP", Currencies.storedCode("  "))
    }
}
