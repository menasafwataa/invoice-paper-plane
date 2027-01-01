package com.almandoub.nativeapp

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import com.almandoub.nativeapp.printing.SheetPdf
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * **حد الصفحة في PDF** — عند سطر أبيض، مش عند رقم ثابت.
 *
 * كان الرسم شريحة واحدة طويلة بتتقطع كل ارتفاع صفحة، فأي سطر يقع على الحد بيتقطع نصين (سطر بند،
 * سطر كشف، سطر رصيد). الاختبار ده بيقيس حاجتين: إن السطر الأبيض بين السطور بيتلاقى، وإن القطع
 * بيتحرك له بدل ما يقطع نص.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SheetPdfBreakTest {

    /** ورقة بيضا فيها سطور نص سودا في المديات اللي بتتبعت. */
    private fun strip(lines: List<IntRange>, width: Int = 200, height: Int = 120): Bitmap {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.WHITE)
        val paint = Paint().apply { color = Color.BLACK }
        for (r in lines) {
            canvas.drawRect(10f, r.first.toFloat(), (width - 10).toFloat(), (r.last + 1).toFloat(), paint)
        }
        return bitmap
    }

    /** المسافة البيضا بين سطرين = سطر فاضي، واللي جوه النص مش فاضي. */
    @Test
    fun the_gap_between_two_lines_is_blank_and_the_text_is_not() {
        val bitmap = strip(listOf(10..30, 60..80))
        assertEquals("آخر سطر فاضي قبل السطر التاني", 59, SheetPdf.lastBlankRow(bitmap, 35, 60))
        assertEquals("جوه سطر النص مفيش سطر فاضي", -1, SheetPdf.lastBlankRow(bitmap, 10, 31))
    }

    /**
     * **السطر اللي على الحد بيتنقل للصفحة اللي بعدها كامل**: صفحة ١٠٠، سطر من ٩٥ لـ١٠٥ (بيقطع
     * الحد)، وأول سطر أبيض بعده عند ١١٠ — القطع بيتحرك لـ١١٠.
     */
    @Test
    fun a_line_on_the_boundary_moves_the_break_to_the_gap_after_it() {
        val y = SheetPdf.nextBreak(0, 100, 400) { from, to -> if (from <= 110 && 110 < to) 110 else -1 }
        assertEquals(110, y)
    }

    /** من غير أي سطر أبيض في المدى، الحد القديم بيفضل زي ما هو (مفيش صفحة بتضيع). */
    @Test
    fun without_a_blank_row_the_old_boundary_stays() {
        assertEquals(100, SheetPdf.nextBreak(0, 100, 400) { _, _ -> -1 })
    }

    /** آخر صفحة بتخلص عند آخر المحتوى — مش بتعمل صفحة فاضية. */
    @Test
    fun the_last_page_stops_at_the_end_of_the_content() {
        assertEquals(250, SheetPdf.nextBreak(200, 100, 250) { _, _ -> -1 })
    }

    /** القطع بيقدم دايمًا — قيمة غلط من القراءة ما تعملش لوب لا نهائي. */
    @Test
    fun the_break_always_moves_forward() {
        assertEquals(101, SheetPdf.nextBreak(100, 1, 1000) { _, _ -> 100 })
        assertEquals(100, SheetPdf.nextBreak(0, 100, 400) { _, _ -> 0 })
    }
}
