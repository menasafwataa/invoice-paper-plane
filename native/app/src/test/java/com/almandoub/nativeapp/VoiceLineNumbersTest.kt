package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * **سعر السطر الصوتي لازم يتحفظ زي ما المستخدم شافه** (عيب المراجع، ٢ يناير ٢٠٢٧).
 *
 * العيب كان: خانة السعر بتتملى بـ`Tokens.money` («1,200.00 ج.م»)، والقراءة بـ`toDoubleOrNull`
 * ⇒ `null` ⇒ السطر بيتحفظ بسعر البرنامج مش سعر الخانة. والكمية «٢٠» كانت بترجع `null` ⇒ ١.
 *
 * التست ده بيحرس الطرفين: العرض (`editNumber`) والقراءة (`parseNumber`).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class VoiceLineNumbersTest {

    @Test
    fun a_a_formatted_price_in_the_box_reads_back_as_the_same_number() {
        Currency.set("ج.م")
        // الرقم اللي كان بيتحفظ غلط: «1,200.00»
        assertEquals(1200.0, Tokens.parseNumber("1,200.00")!!, 0.0001)
        // وبنفس الصيغة اللي `money` بتطلعها (رقم + رمز بلاصق)
        assertEquals(1200.0, Tokens.parseNumber("1,200.00\u00A0ج.م")!!, 0.0001)
        assertEquals(1200.0, Tokens.parseNumber(Tokens.money(1200.0))!!, 0.0001)
    }

    @Test
    fun b_arabic_digits_read_as_numbers() {
        assertEquals(20.0, Tokens.parseNumber("٢٠")!!, 0.0001)
        assertEquals(1200.0, Tokens.parseNumber("١٢٠٠")!!, 0.0001)
        assertEquals(20.5, Tokens.parseNumber("٢٠٫٥")!!, 0.0001)
        assertEquals(7.0, Tokens.parseNumber("۷")!!, 0.0001) // فارسية
    }

    @Test
    fun c_the_box_shows_a_plain_number_and_reads_back_exactly() {
        for (v in listOf(0.0, 1.0, 20.0, 1200.0, 6240.5, 99999.99)) {
            val shown = Tokens.editNumber(v)
            assertEquals("الخانة بتعرض $v بشكل غلط: $shown", v, Tokens.parseNumber(shown)!!, 0.0001)
        }
        // **من غير فواصل ولا رمز**: الخانة اللي بتتحوّل لرقم ما تشيلش فواصل.
        assertEquals("1200", Tokens.editNumber(1200.0))
        assertEquals("6240.5", Tokens.editNumber(6240.5))
    }

    @Test
    fun d_junk_still_returns_null_so_the_screen_keeps_its_old_behaviour() {
        assertNull(Tokens.parseNumber(""))
        assertNull(Tokens.parseNumber("  "))
        assertNull(Tokens.parseNumber("ملوخية"))
    }
}
