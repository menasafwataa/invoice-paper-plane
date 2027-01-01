package com.almandoub.nativeapp.printing

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **بروفايل الطابعة**: الافتراضي، والاختيار بين اللغات، والقلب، وعرض الورق المخصص.
 *
 * الاختبارات دي هي اللي بتضمن إن «اختيار البروفايل الصح بيغيّر البايتات» — نفس الورقة، نفس
 * الأرقام، وأوامر مختلفة.
 */
class PrinterProfileTest {

    private class FakeRasterizer(private val width: Int = 384) : Rasterizer {
        var lastDots: Int? = null
        override fun render(doc: ReceiptDoc, dots: Int): List<RasterImage> {
            lastDots = dots
            return listOf(RasterImage.fromPixels(width, 4) { x, y -> y == 0 && x % 2 == 0 })
        }
    }

    private fun doc() = ReceiptDoc(
        listOf(
            ReceiptDoc.Block.Title("محل"),
            ReceiptDoc.Block.Kv("الحساب السابق", "1,000.00"),
            ReceiptDoc.Block.Cut,
        )
    )

    // ---------------------------------------------------------------- الافتراضي

    @Test
    fun a_new_printer_starts_on_esc_pos_and_58mm() {
        val config = PrinterConfig.forNewPrinter()
        assertEquals(PrinterLanguage.ESC_POS, config.language)
        assertEquals(PaperWidth.MM58, config.width)
        assertEquals(384, config.dotsSafe)
        assertEquals(32, config.colsSafe)
        assertEquals(TextEncoding.CP864, config.encoding)
        assertEquals(PrintSpeed.DEFAULT, config.speed)
        assertEquals(PrintDensity.DEFAULT, config.density)
        assertEquals(false, config.upsideDown)
        assertEquals(1, config.copiesSafe)
    }

    @Test
    fun paper_widths_are_the_standard_203dpi_widths() {
        assertEquals(384, PaperWidth.MM58.dots)
        assertEquals(512, PaperWidth.MM76.dots)
        assertEquals(576, PaperWidth.MM80.dots)
        // ٤٢ حرف في ٧٦ مم (٥١٢ ÷ ١٢)
        assertEquals(42, PaperWidth.MM76.cols)
    }

    @Test
    fun a_custom_dot_width_wins_over_the_preset() {
        val config = PrinterConfig(width = PaperWidth.MM58, dots = 696)
        assertEquals(696, config.dotsSafe)
        assertEquals(58, config.colsSafe)
        // ٠ = استخدم المقاس الجاهز
        assertEquals(384, PrinterConfig(width = PaperWidth.MM58, dots = 0).dotsSafe)
        // قيمة بايظة بترجع للمقاس الجاهز
        assertEquals(384, PrinterConfig(width = PaperWidth.MM58, dots = 9000).dotsSafe)
    }

    // ---------------------------------------------------------------- الاختيار بين اللغات

    /** نفس الورقة بلغتين مختلفتين لازم تطلع بايتات مختلفة، وكل واحدة بتبدأ بأوامر لغتها. */
    @Test
    fun the_profile_language_changes_the_bytes() {
        val raster = FakeRasterizer()
        val escpos = PrintPayload.build(doc(), PrinterConfig(), raster)
        val star = PrintPayload.build(doc(), PrinterConfig(language = PrinterLanguage.STAR), raster)
        val zpl = PrintPayload.build(doc(), PrinterConfig(language = PrinterLanguage.ZPL), raster)
        val cpcl = PrintPayload.build(doc(), PrinterConfig(language = PrinterLanguage.CPCL), raster)
        val brother = PrintPayload.build(doc(), PrinterConfig(language = PrinterLanguage.BROTHER), raster)

        // ESC/POS وStar بيبدأوا بنفس التصفير (ESC @)، فالفرق بيبان من تاني شريحة
        assertNotEquals(escpos.chunks[1].toList(), star.chunks[1].toList())
        assertNotEquals(escpos.chunks.first().toList(), zpl.chunks.first().toList())

        // ESC/POS: تصفير ESC @
        assertArrayEquals(byteArrayOf(0x1B, 0x40), escpos.chunks.first())
        // Star: تصفير ESC @ وبعده دخول الراستر ESC * r A
        assertArrayEquals(byteArrayOf(0x1B, 0x40), star.chunks.first())
        assertArrayEquals(Star.RASTER_INIT, star.chunks[1])
        assertArrayEquals(Star.RASTER_ENTER, star.chunks[2])
        // ZPL: ليبل ^XA
        assertTrue(String(zpl.chunks.first(), Charsets.US_ASCII).startsWith("^XA"))
        // CPCL: جلسة !
        assertTrue(String(cpcl.chunks.first(), Charsets.US_ASCII).startsWith("! 0 200 200"))
        // براذر: ٢٠٠ بايت تصفير
        assertEquals(0, brother.chunks.first()[0].toInt())
        assertEquals(0, brother.chunks.first()[199].toInt())

        assertEquals(PrinterLanguage.ZPL, zpl.language)
        assertEquals(PrintPayload.Mode.RASTER, brother.mode)
    }

    @Test
    fun the_language_reaches_the_rasterizer_with_the_profile_width() {
        val raster = FakeRasterizer()
        PrintPayload.build(doc(), PrinterConfig(language = PrinterLanguage.ZPL, dots = 696), raster)
        assertEquals(696, raster.lastDots)
        PrintPayload.build(doc(), PrinterConfig(language = PrinterLanguage.CPCL, width = PaperWidth.MM76), raster)
        assertEquals(512, raster.lastDots)
    }

    // ---------------------------------------------------------------- القلب ١٨٠°

    @Test
    fun upside_down_flips_the_bitmap() {
        val raster = object : Rasterizer {
            override fun render(doc: ReceiptDoc, dots: Int): List<RasterImage> =
                listOf(RasterImage.fromPixels(dots, 4) { x, y -> x == 0 && y == 0 })
        }
        val normal = PrintPayload.build(doc(), PrinterConfig(width = PaperWidth.MM58), raster)
        val flipped = PrintPayload.build(doc(), PrinterConfig(width = PaperWidth.MM58, upsideDown = true), raster)

        // ESC @ (2) + GS v 0 m xL xH yL yH (8) + الصفوف. الصف الأول في العادي أول بت في أول بايت.
        val normalBand = normal.chunks[1]
        val flippedBand = flipped.chunks[1]
        assertEquals(0x80.toByte(), normalBand[8])
        // بعد القلب النقطة بتبقى آخر نقطة في آخر سطر: (383, 3) = البايت 47 من الصف ٣ = 0x01
        assertEquals(0x01, flippedBand[8 + 3 * 48 + 47].toInt())
        assertEquals(0x00, flippedBand[8].toInt())
    }

    @Test
    fun rotating_twice_gives_the_same_image_back() {
        val image = RasterImage.fromPixels(384, 5) { x, y -> (x * 7 + y * 13) % 11 == 0 }
        val back = image.rotated180().rotated180()
        assertEquals(image.width, back.width)
        assertEquals(image.height, back.height)
        assertArrayEquals(image.bits, back.bits)
    }

    @Test
    fun a_single_pixel_moves_to_the_opposite_corner() {
        val image = RasterImage.fromPixels(8, 3) { x, y -> x == 0 && y == 0 }
        val flipped = image.rotated180()
        assertTrue(flipped.isBlack(7, 2))
        assertTrue(!flipped.isBlack(0, 0))
    }

    // ---------------------------------------------------------------- الحفظ

    @Test
    fun a_profile_survives_a_round_trip() {
        val config = PrinterConfig(
            transport = Transport.BLE,
            address = "00:11:22:33:44:55",
            name = "براذر QL-820\nالورشة",
            width = PaperWidth.MM76,
            copies = 2,
            logo = false,
            arabic = ArabicMode.CODE_PAGE,
            textArabic = true,
            language = PrinterLanguage.BROTHER,
            dots = 696,
            encoding = TextEncoding.CP437,
            speed = PrintSpeed.SLOW,
            density = PrintDensity.DARK,
            upsideDown = true,
        )
        val decoded = PrinterProfileCodec.decode(PrinterProfileCodec.encode(config))
        assertEquals(config, decoded)
    }

    @Test
    fun an_empty_or_old_profile_falls_back_to_the_defaults() {
        assertEquals(PrinterConfig.forNewPrinter().language, PrinterProfileCodec.decode(null).language)
        assertEquals(PaperWidth.MM58, PrinterProfileCodec.decode("").width)
        // بروفايل من نسخة أقدم فيه الحقول القديمة بس
        val old = PrinterProfileCodec.decode("transport=BLUETOOTH\naddress=AA:BB\nwidth=MM80\ncopies=1\nlogo=true\narabic=BITMAP")
        assertEquals("AA:BB", old.address)
        assertEquals(PaperWidth.MM80, old.width)
        assertEquals(PrinterLanguage.ESC_POS, old.language)
        assertEquals(TextEncoding.CP864, old.encoding)
        // قيمة غريبة بترجع للافتراضي بدل ما ترمي استثناء
        assertEquals(PrinterLanguage.ESC_POS, PrinterProfileCodec.decode("language=NOPE").language)
        assertEquals(PaperWidth.MM80, PrinterProfileCodec.decode("width=NOPE").width)
    }

    @Test
    fun each_printer_has_its_own_key() {
        assertEquals("BLUETOOTH|AA:BB", PrinterConfig(address = "aa:bb").key)
        assertNotEquals(
            PrinterConfig(transport = Transport.BLE, address = "AA:BB").key,
            PrinterConfig(transport = Transport.BLUETOOTH, address = "AA:BB").key,
        )
    }

    // ---------------------------------------------------------------- التخمين من الاسم

    @Test
    fun printer_names_guess_the_right_language() {
        assertEquals(PrinterLanguage.BROTHER, PrinterGuess.kindOf("Brother QL-820NWB").language)
        assertEquals(PrinterLanguage.BROTHER, PrinterGuess.kindOf("QL-700").language)
        assertEquals(PrinterLanguage.ZPL, PrinterGuess.kindOf("Zebra ZD421").language)
        assertEquals(PrinterLanguage.CPCL, PrinterGuess.kindOf("ZQ320").language)
        assertEquals(PrinterLanguage.STAR, PrinterGuess.kindOf("Star SM-L200").language)
        assertEquals(PrinterLanguage.ESC_POS, PrinterGuess.kindOf("XP-P323B").language)
        assertEquals(PrinterLanguage.ESC_POS, PrinterGuess.kindOf("BlueTooth Printer").language)
        // ٥٨/٨٠ في الاسم بيحددوا العرض
        assertEquals(384, PrinterGuess.dotsOf("XP-58 Printer"))
        assertEquals(576, PrinterGuess.dotsOf("XP-80 Printer"))
        assertEquals(696, PrinterGuess.dotsOf("Brother QL-820NWB"))
    }

    @Test
    fun text_mode_is_available_only_where_the_language_has_text() {
        assertTrue(!PrinterLanguage.ESC_POS.rasterOnly)
        assertTrue(!PrinterLanguage.STAR.rasterOnly)
        assertTrue(PrinterLanguage.ZPL.rasterOnly)
        assertTrue(PrinterLanguage.CPCL.rasterOnly)
        assertTrue(PrinterLanguage.BROTHER.rasterOnly)
        assertNull(PrintPayload.build(doc(), PrinterConfig(language = PrinterLanguage.ZPL), FakeRasterizer()).note)
    }
}
