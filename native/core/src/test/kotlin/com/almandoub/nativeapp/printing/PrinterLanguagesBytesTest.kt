package com.almandoub.nativeapp.printing

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **بايتات كل لغة على أوامر معروفة** — زي اختبار ESC/POS بالظبط: كل أمر متقارن بالمواصفة،
 * فأي بايت بيتغيّر بيفشل هنا قبل ما يوصل لطابعة.
 *
 * المصادر: STAR Line Mode Command Specifications Rev 1.80 · Brother QL Raster Command Reference ·
 * Zebra CPCL Programming Manual · ZPL.
 */
class PrinterLanguagesBytesTest {

    // ---------------------------------------------------------------- Star

    @Test
    fun star_line_mode_commands() {
        assertArrayEquals(byteArrayOf(0x1B, 0x40), Star.init())
        // المحاذاة عند Star: ESC GS a n (مش ESC a n — دي معناها تغذية الورق)
        assertArrayEquals(byteArrayOf(0x1B, 0x1D, 0x61, 0x00), Star.align(EscPos.Align.LEFT))
        assertArrayEquals(byteArrayOf(0x1B, 0x1D, 0x61, 0x01), Star.align(EscPos.Align.CENTER))
        assertArrayEquals(byteArrayOf(0x1B, 0x1D, 0x61, 0x02), Star.align(EscPos.Align.RIGHT))
        assertArrayEquals(byteArrayOf(0x1B, 0x45, 0x01), Star.bold(true))
        assertArrayEquals(byteArrayOf(0x1B, 0x69, 0x01, 0x01), Star.doubleSize(true))
        assertArrayEquals(byteArrayOf(0x1B, 0x69, 0x00, 0x00), Star.doubleSize(false))
        assertArrayEquals(byteArrayOf(0x1B, 0x61, 0x04), Star.feed(4))
        assertArrayEquals(byteArrayOf(0x1B, 0x64, 0x00), Star.cut())
        // صفحة العربي عند Star = 14 (0x0E)
        assertArrayEquals(byteArrayOf(0x1B, 0x1D, 0x74, 0x0E), Star.codePage(TextEncoding.CP864.starPage))
    }

    @Test
    fun star_raster_commands() {
        assertArrayEquals(byteArrayOf(0x1B, 0x2A, 0x72, 0x52), Star.RASTER_INIT)
        assertArrayEquals(byteArrayOf(0x1B, 0x2A, 0x72, 0x41), Star.RASTER_ENTER)
        assertArrayEquals(byteArrayOf(0x1B, 0x2A, 0x72, 0x42), Star.RASTER_QUIT)
        // طول الصفحة 0 = طباعة متصلة: الرقم بحروف ASCII بعدين NUL
        assertArrayEquals(byteArrayOf(0x1B, 0x2A, 0x72, 0x50, 0x30, 0x00), Star.rasterPageLength(0))
        assertArrayEquals(byteArrayOf(0x1B, 0x2A, 0x72, 0x51, 0x32, 0x00), Star.rasterQuality(2))
        assertArrayEquals(byteArrayOf(0x1B, 0x0C, 0x00), Star.RASTER_PRINT)
    }

    /** سطر الصورة: `b n1 n2 data` — n1+n2×256 = عدد البايتات. */
    @Test
    fun star_raster_line_carries_its_length() {
        val row = ByteArray(48) { 0x80.toByte() }
        val line = Star.rasterLine(row)
        assertEquals(0x62, line[0].toInt())
        assertEquals(48, line[1].toInt() and 0xFF)
        assertEquals(0, line[2].toInt())
        assertEquals(51, line.size)
        assertArrayEquals(row, line.copyOfRange(3, 51))

        // سطر ٥٧٦ نقطة = ٧٢ بايت = 0x48
        val wide = Star.rasterLine(ByteArray(72))
        assertEquals(0x48, wide[1].toInt())
        assertEquals(0, wide[2].toInt())
    }

    // ---------------------------------------------------------------- ZPL

    private fun eightByTwo(): RasterImage = RasterImage.fromPixels(8, 2) { _, y -> y == 0 }

    @Test
    fun zpl_label_wraps_the_image_in_xa_xz() {
        val text = String(Zpl.label(eightByTwo(), 384), Charsets.US_ASCII)
        assertTrue(text.startsWith("^XA\n"))
        assertTrue(text.contains("^PW384\n"))
        assertTrue(text.contains("^LL2\n"))
        assertTrue(text.contains("^GFA,2,2,1,FF00"))
        assertTrue(text.trimEnd().endsWith("^XZ"))
        // الافتراضي ما بيبعتش غمقان ولا سرعة
        assertTrue(!text.contains("^MD"))
        assertTrue(!text.contains("^PR"))
    }

    @Test
    fun zpl_darkness_and_speed_are_sent_only_when_chosen() {
        val text = String(
            Zpl.label(eightByTwo(), 576, PrintSpeed.FAST, PrintDensity.DARK),
            Charsets.US_ASCII,
        )
        assertTrue(text.contains("^MD12\n"))
        assertTrue(text.contains("^PR8\n"))
        assertTrue(text.contains("^PW576\n"))
    }

    // ---------------------------------------------------------------- CPCL

    @Test
    fun cpcl_label_header_and_expanded_graphics() {
        val text = String(Cpcl.label(eightByTwo(), 384), Charsets.US_ASCII)
        assertTrue(text.startsWith("! 0 200 200 2 1\r\n"))
        assertTrue(text.contains("PAGE-WIDTH 384\r\n"))
        assertTrue(text.contains("EG 1 2 0 0 FF00\r\n"))
        assertTrue(text.contains("FORM\r\nPRINT\r\n"))
        assertTrue(!text.contains("SPEED"))
        assertTrue(!text.contains("CONTRAST"))
    }

    @Test
    fun cpcl_speed_and_contrast() {
        val text = String(Cpcl.label(eightByTwo(), 576, PrintSpeed.SLOW, PrintDensity.DARK), Charsets.US_ASCII)
        assertTrue(text.contains("SPEED 2\r\n"))
        assertTrue(text.contains("CONTRAST 2\r\n"))
        // الفاتح مش موجود في CPCL، فما بنبعتش أمر
        assertTrue(Cpcl.contrast(PrintDensity.LIGHT) == null)
    }

    // ---------------------------------------------------------------- براذر

    @Test
    fun brother_prelude_is_invalidate_then_raster_mode() {
        val prelude = BrotherRaster.prelude()
        assertEquals(200 + 4 + 2, prelude.size)
        for (i in 0 until 200) assertEquals(0, prelude[i].toInt())
        assertArrayEquals(byteArrayOf(0x1B, 0x69, 0x61, 0x01), prelude.copyOfRange(200, 204))
        assertArrayEquals(byteArrayOf(0x1B, 0x40), prelude.copyOfRange(204, 206))
    }

    @Test
    fun brother_print_information_carries_the_row_count() {
        val info = BrotherRaster.printInfo(rows = 2, pageIndex = 0)
        assertArrayEquals(
            byteArrayOf(
                0x1B, 0x69, 0x7A,
                0x80.toByte(), 0x00, 0x00, 0x00,
                0x02, 0x00, 0x00, 0x00,
                0x00, 0x00,
            ),
            info,
        )
        // ٥١٢ سطر = 0x0200
        val big = BrotherRaster.printInfo(rows = 512, pageIndex = 1)
        assertEquals(0x00, big[7].toInt())
        assertEquals(0x02, big[8].toInt())
        assertEquals(1, big[11].toInt())
    }

    /** سطر الصورة لازم يساوي عرض رأس الطباعة (٩٠ بايت)، والصورة بتتوسّط. */
    @Test
    fun brother_row_is_centered_in_the_print_head() {
        val row = BrotherRaster.row(eightByTwo(), 0, dots = 384, head = BrotherRaster.HEAD_BYTES_720)
        assertEquals(93, row.size)
        assertEquals(0x67, row[0].toInt())
        assertEquals(0x00, row[1].toInt())
        assertEquals(90, row[2].toInt() and 0xFF)
        // ٣٨٤ نقطة في رأس ٧٢٠: البداية عند النقطة ١٦٨ = البايت ٢١
        val firstByte = 3 + (720 - 384) / 2 / 8
        assertEquals(0xFF.toByte(), row[firstByte])
        for (i in 3 until firstByte) assertEquals(0, row[i].toInt())
        // باقي السطر أصفار (مفيش نقط بره الصورة)
        for (i in firstByte + 1 until row.size) assertEquals(0, row[i].toInt())
    }

    @Test
    fun brother_page_ends_with_control_z_only_on_the_last_page() {
        val image = RasterImage.blank(384, 2)
        val middle = BrotherRaster.page(image, 384, 0, last = false)
        val last = BrotherRaster.page(image, 384, 1, last = true)
        assertEquals(0x0C, middle.last().toInt())
        assertEquals(0x1A, last.last().toInt())
        assertEquals(1, last[11].toInt())
    }

    @Test
    fun brother_head_width_switches_on_big_labels() {
        assertEquals(BrotherRaster.HEAD_BYTES_720, BrotherRaster.headBytes(384))
        assertEquals(BrotherRaster.HEAD_BYTES_720, BrotherRaster.headBytes(696))
        assertEquals(BrotherRaster.HEAD_BYTES_1296, BrotherRaster.headBytes(1056))
    }
}
