package com.almandoub.nativeapp.printing

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **بايتات ESC/POS بالحرف** — كل أمر متقارن بتسلسل معروف من المواصفة، والصورة متقارنة بايت بايت.
 * لو أي بايت اتغيّر (ترتيب، طول، إشارة) الاختبار بيفشل قبل ما حد يوصّل طابعة.
 */
class EscPosBytesTest {

    @Test
    fun init_is_esc_at() {
        assertArrayEquals(byteArrayOf(0x1B, 0x40), EscPos.init())
        assertArrayEquals(byteArrayOf(0x1B, 0x40), EscPos.INIT)
    }

    @Test
    fun align_center_is_esc_a_1() {
        assertArrayEquals(byteArrayOf(0x1B, 0x61, 0x00), EscPos.align(EscPos.Align.LEFT))
        assertArrayEquals(byteArrayOf(0x1B, 0x61, 0x01), EscPos.align(EscPos.Align.CENTER))
        assertArrayEquals(byteArrayOf(0x1B, 0x61, 0x02), EscPos.align(EscPos.Align.RIGHT))
    }

    @Test
    fun bold_feed_cut_codepage_bytes() {
        assertArrayEquals(byteArrayOf(0x1B, 0x45, 0x01), EscPos.bold(true))
        assertArrayEquals(byteArrayOf(0x1B, 0x45, 0x00), EscPos.bold(false))
        assertArrayEquals(byteArrayOf(0x1B, 0x64, 0x04), EscPos.feed(4))
        assertArrayEquals(byteArrayOf(0x1D, 0x56, 0x41, 0x00), EscPos.cut())
        // صفحة العربي CP864 = 22 = 0x16
        assertArrayEquals(byteArrayOf(0x1B, 0x74, 0x16), EscPos.codePage(EscPos.CODE_PAGE_864))
    }

    /** ٨٠ مم = ٥٧٦ نقطة = ٧٢ بايت في السطر (0x48) — والصورة سطرين. */
    @Test
    fun raster_80mm_header_and_pixels() {
        // سطر ١: أول نقطة سودا وآخر نقطة سودا. سطر ٢: النقطة رقم ٩ سودا (أول بت في البايت التاني).
        val image = RasterImage.fromPixels(PaperWidth.MM80.dots, 2) { x, y ->
            (y == 0 && (x == 0 || x == 575)) || (y == 1 && x == 8)
        }
        val bands = EscPos.raster(image)
        assertEquals("شريحة واحدة", 1, bands.size)

        val bytes = bands[0]
        val header = byteArrayOf(
            0x1D, 0x76, 0x30, 0x00, // GS v 0 m=0
            0x48, 0x00, // xL xH = 72 بايت
            0x02, 0x00, // yL yH = سطرين
        )
        assertArrayEquals(header, bytes.copyOfRange(0, header.size))
        assertEquals(header.size + 72 * 2, bytes.size)

        val row0 = bytes.copyOfRange(header.size, header.size + 72)
        assertEquals(0x80.toByte(), row0[0]) // أول نقطة
        assertEquals(0x01, row0[71].toInt() and 0x01) // آخر نقطة في آخر بايت
        val row1 = bytes.copyOfRange(header.size + 72, header.size + 144)
        assertEquals(0x00, row1[0].toInt())
        assertEquals(0x80.toByte(), row1[1])
    }

    /** ٥٨ مم = ٣٨٤ نقطة = ٤٨ بايت في السطر (0x30). */
    @Test
    fun raster_58mm_is_48_bytes_per_row() {
        val image = RasterImage.blank(PaperWidth.MM58.dots, 3)
        val band = EscPos.raster(image).single()
        assertEquals(0x30, band[4].toInt())
        assertEquals(0x00, band[5].toInt())
        assertEquals(0x03, band[6].toInt())
        assertEquals(8 + 48 * 3, band.size)
    }

    /** ورقة طويلة: بتتقسم شرايح ٢٥٥ سطر، وكل شريحة بأمرها وارتفاعها. */
    @Test
    fun long_receipt_is_split_into_255_row_bands() {
        val image = RasterImage.blank(PaperWidth.MM80.dots, 600)
        val bands = EscPos.raster(image)
        assertEquals(3, bands.size)
        assertEquals(255, bands[0][6].toInt() and 0xFF)
        assertEquals(0, bands[0][7].toInt())
        assertEquals(255, bands[1][6].toInt() and 0xFF)
        assertEquals(90, bands[2][6].toInt() and 0xFF)
        for (b in bands) {
            assertEquals(0x1D, b[0].toInt() and 0xFF)
            assertEquals(0x76, b[1].toInt() and 0xFF)
            assertEquals(0x30, b[2].toInt() and 0xFF)
        }
    }

    /** اللوجو: ٨×٢ نقطة، أول سطر كله سودا والتاني كله أبيض. */
    @Test
    fun logo_raster_is_exact_bytes() {
        val logo = RasterImage.fromPixels(8, 2) { _, y -> y == 0 }
        val band = EscPos.raster(logo).single()
        assertArrayEquals(byteArrayOf(0x1D, 0x76, 0x30, 0x00, 0x01, 0x00, 0x02, 0x00), band.copyOfRange(0, 8))
        assertEquals(0xFF.toByte(), band[8])
        assertEquals(0x00, band[9].toInt())
        assertTrue("اللوجو اتقص على عرض الورقة قبل الإرسال", logo.width == 8)
    }
}
