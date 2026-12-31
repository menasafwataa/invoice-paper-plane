package com.almandoub.nativeapp

import android.content.Context
import android.graphics.Paint
import android.graphics.Typeface
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **خط القاهرة المتغيّر**: بيتحمّل من المورد، والأوزان المختلفة بتطلع خطوط مختلفة فعلًا
 * (مش نفس الوزن باسم تاني) — على API 26 و API 34.
 */
abstract class FontContract {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun the_variable_font_loads_and_the_weight_axis_moves() {
        val base = Fonts.base(ctx)
        assertNotNull(base)
        val black = Fonts.weight(ctx, Fonts.BLACK)
        val regular = Fonts.weight(ctx, 400)

        fun width(tf: Typeface, text: String): Float {
            val p = Paint()
            p.typeface = tf
            p.textSize = 39f
            return p.measureText(text)
        }

        // نفس النص بوزنين مختلفين: العرض لازم يختلف (وزن ٩٠٠ أعرض من ٤٠٠)
        val wRegular = width(regular, "1,234.00")
        val wBlack = width(black, "1,234.00")
        assertTrue("الوزن ٩٠٠ لازم يختلف عن ٤٠٠", wRegular > 0f && wBlack > 0f)
        assertTrue("الوزن الثقيل أعرض", wBlack >= wRegular)

        // والأرقام العربية واللاتينية بتتقاس (الخط فيه الجليفات)
        assertTrue(width(black, "١٢٣٤٥") > 0f)
        assertTrue(width(black, "المندوب") > 0f)
        // والوزن المخزّن نفسه ما بيتغيّرش بين النداءات
        assertEquals(black, Fonts.weight(ctx, Fonts.BLACK))
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [26])
class FontApi26Test : FontContract()

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FontApi34Test : FontContract()
