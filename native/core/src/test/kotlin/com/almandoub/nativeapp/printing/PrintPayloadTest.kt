package com.almandoub.nativeapp.printing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **الاختيار بين النص والصورة**: العربي بيروح صورة دايمًا إلا لو المندوب قال إن طابعته بتوصل
 * الحروف؛ واللورق اللاتيني بيروح نص (أسرع). والعرض ٥٨ ولا ٨٠ بيمشي مع الورقة للراسم.
 */
class PrintPayloadTest {

    private class FakeRasterizer : Rasterizer {
        var lastWidth: PaperWidth? = null
        var calls = 0
        override fun render(doc: ReceiptDoc, width: PaperWidth): List<RasterImage> {
            lastWidth = width
            calls++
            return listOf(RasterImage.fromPixels(width.dots, 4) { x, y -> y == 0 && x % 2 == 0 })
        }
    }

    private fun arabicDoc() = ReceiptDoc(
        listOf(
            ReceiptDoc.Block.Title("محل"),
            ReceiptDoc.Block.Kv("الحساب السابق", "1,000.00"),
            ReceiptDoc.Block.Cut,
        )
    )

    private fun latinDoc() = ReceiptDoc(
        listOf(
            ReceiptDoc.Block.Title("Shop"),
            ReceiptDoc.Block.Kv("Total", "1,000.00"),
            ReceiptDoc.Block.Cut,
        )
    )

    @Test
    fun arabic_goes_as_a_bitmap_at_80mm() {
        val r = FakeRasterizer()
        val job = PrintPayload.build(arabicDoc(), PrinterConfig(), r)
        assertEquals(PrintPayload.Mode.RASTER, job.mode)
        assertEquals(PaperWidth.MM80, r.lastWidth)
        assertEquals(1, r.calls)
        // init + شرايح + تغذية + قص
        assertEquals(0x1B, job.chunks.first()[0].toInt() and 0xFF)
        assertEquals(0x1D, job.chunks.last()[0].toInt() and 0xFF)
        assertEquals(0x56, job.chunks.last()[1].toInt() and 0xFF)
        assertTrue(job.byteCount > 0)
        assertNull(job.note)
    }

    @Test
    fun width_58mm_reaches_the_rasterizer() {
        val r = FakeRasterizer()
        PrintPayload.build(arabicDoc(), PrinterConfig(width = PaperWidth.MM58), r)
        assertEquals(PaperWidth.MM58, r.lastWidth)
    }

    @Test
    fun copies_repeat_the_bands_and_the_cut() {
        val r = FakeRasterizer()
        val one = PrintPayload.build(arabicDoc(), PrinterConfig(copies = 1), r)
        val two = PrintPayload.build(arabicDoc(), PrinterConfig(copies = 2), r)
        assertEquals(2, two.chunks.count { it.contentEquals(EscPos.cut()) })
        assertEquals(1, one.chunks.count { it.contentEquals(EscPos.cut()) })
        assertTrue(two.byteCount > one.byteCount)
    }

    @Test
    fun latin_text_goes_as_code_page_bytes() {
        val r = FakeRasterizer()
        val job = PrintPayload.build(latinDoc(), PrinterConfig(arabic = ArabicMode.CODE_PAGE), r)
        assertEquals(PrintPayload.Mode.TEXT, job.mode)
        assertEquals(0, r.calls)
        val bytes = job.chunks.single()
        assertEquals(0x1B, bytes[0].toInt() and 0xFF)
        assertEquals(0x40, bytes[1].toInt() and 0xFF)
        assertEquals(0x1B, bytes[2].toInt() and 0xFF)
        assertEquals(0x74, bytes[3].toInt() and 0xFF)
        assertEquals(22, bytes[4].toInt() and 0xFF)
        assertTrue(String(bytes, Charsets.US_ASCII).contains("Total: 1,000.00"))
    }

    /** مندوب طلب كود بيدج والورقة فيها عربي: بنرجع صورة ونقول السبب. */
    @Test
    fun arabic_on_code_page_falls_back_to_bitmap_with_a_reason() {
        val r = FakeRasterizer()
        val job = PrintPayload.build(arabicDoc(), PrinterConfig(arabic = ArabicMode.CODE_PAGE), r)
        assertEquals(PrintPayload.Mode.RASTER, job.mode)
        assertNotNull(job.note)
        assertTrue(job.note!!.contains("صورة"))
    }

    /** ولو المندوب قال إن طابعته بتوصل الحروف، بنبعت النص. */
    @Test
    fun arabic_on_a_shaping_printer_can_still_be_text() {
        val r = FakeRasterizer()
        val job = PrintPayload.build(
            ReceiptDoc(listOf(ReceiptDoc.Block.Line("فاتورة"), ReceiptDoc.Block.Cut)),
            PrinterConfig(arabic = ArabicMode.CODE_PAGE, textArabic = true),
            r,
        )
        assertEquals(PrintPayload.Mode.TEXT, job.mode)
    }
}
