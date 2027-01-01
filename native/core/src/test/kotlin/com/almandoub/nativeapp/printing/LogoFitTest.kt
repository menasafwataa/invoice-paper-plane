package com.almandoub.nativeapp.printing

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * **اللوجو على الورق**: بيتقصّر على عرض الورقة وارتفاع أقصى، والنسبة بتفضل زي ما هي.
 * ٨٠ مم = ٥٧٦ نقطة، و٥٨ مم = ٣٨٤ نقطة.
 */
class LogoFitTest {

    @Test
    fun tall_logo_is_capped_by_the_max_height() {
        val box = LogoFit.size(800, 400, PaperWidth.MM80.dots, 160)
        assertEquals(320, box.width)
        assertEquals(160, box.height)
    }

    @Test
    fun wide_logo_is_capped_by_the_paper_width() {
        val box = LogoFit.size(2000, 500, PaperWidth.MM80.dots, 160)
        assertEquals(576, box.width)
        assertEquals(144, box.height)
    }

    @Test
    fun small_logo_is_enlarged_but_still_inside_the_paper() {
        val box = LogoFit.size(100, 50, PaperWidth.MM58.dots, 120)
        assertEquals(240, box.width)
        assertEquals(120, box.height)
    }

    @Test
    fun nothing_is_printed_for_a_broken_image() {
        assertEquals(LogoFit.Box(0, 0), LogoFit.size(0, 100, 576, 160))
        assertEquals(LogoFit.Box(0, 0), LogoFit.size(100, 0, 576, 160))
    }
}
