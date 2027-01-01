package com.almandoub.nativeapp.printing

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **درج الكاش** (عيب ١٥ من المراجع التاني): أمر `ESC p 0 25 250` مع الفاتورة، **بس لما المندوب
 * يفعّله في بروفايل الطابعة** — الافتراضي مقفول، فطابعة مش موصولة بدرج ما بتستلمش الأمر خالص.
 */
class CashDrawerTest {

    /** نفس البايتات اللي في مواصفة ESC/POS: ESC p m t1 t2 = 0x1B 0x70 0x00 0x19 0xFA. */
    private val pulse = byteArrayOf(0x1B, 0x70, 0x00, 0x19, 0xFA.toByte())

    private class FakeRasterizer : Rasterizer {
        override fun render(doc: ReceiptDoc, dots: Int): List<RasterImage> =
            listOf(RasterImage.fromPixels(dots, 4) { x, y -> y == 0 && x % 2 == 0 })
    }

    private fun doc() = ReceiptDoc(
        listOf(
            ReceiptDoc.Block.Title("محل"),
            ReceiptDoc.Block.Kv("المدفوع", "1,000.00"),
            ReceiptDoc.Block.Cut,
        )
    )

    @Test
    fun the_command_is_esc_p_with_25_and_250_milliseconds() {
        assertArrayEquals(pulse, EscPos.drawerPulse())
    }

    /** الافتراضي مقفول — والطباعة العادية ما فيهاش الأمر خالص. */
    @Test
    fun off_by_default_and_the_normal_receipt_has_no_drawer_command() {
        assertFalse(PrinterConfig().cashDrawer)
        assertFalse(PrinterConfig.forNewPrinter().cashDrawer)
        val job = PrintPayload.build(doc(), PrinterConfig(), FakeRasterizer())
        assertEquals("مفيش أمر درج", 0, job.chunks.count { it.contentEquals(pulse) })
    }

    /**
     * **نبضة واحدة بس** (عيب ٤٧): كانت بتتبعت قبل القص وبعده، فالدرج بيتحرك مرتين في دوسة واحدة.
     */
    @Test
    fun cashDrawerPulsesOnce() {
        val job = PrintPayload.build(doc(), PrinterConfig(cashDrawer = true), FakeRasterizer())
        assertEquals("نبضة واحدة", 1, job.chunks.count { it.contentEquals(pulse) })
        val cutAt = job.chunks.indexOfFirst { it.contentEquals(EscPos.cut()) }
        assertTrue("النبضة قبل القص", job.chunks[cutAt - 1].contentEquals(pulse))
        assertTrue("وآخر شريحة هي القص", job.chunks.last().contentEquals(EscPos.cut()))
    }

    /** نسختين = قصّتين، والدرج بيتفتح مرة واحدة بس. */
    @Test
    fun two_copies_still_open_the_drawer_once() {
        val job = PrintPayload.build(doc(), PrinterConfig(copies = 2, cashDrawer = true), FakeRasterizer())
        assertEquals(2, job.chunks.count { it.contentEquals(EscPos.cut()) })
        assertEquals("نبضة واحدة مهما كان عدد النسخ", 1, job.chunks.count { it.contentEquals(pulse) })
    }

    /** وضع النص (كود بيدج) بيشيل النبضة كمان — الورقة نفسها ما بتتغيّرش. */
    @Test
    fun text_mode_carries_the_pulse_too() {
        val latin = ReceiptDoc(listOf(ReceiptDoc.Block.Title("SHOP"), ReceiptDoc.Block.Cut))
        val on = PrintPayload.build(latin, PrinterConfig(arabic = ArabicMode.CODE_PAGE, cashDrawer = true), null)
        val off = PrintPayload.build(latin, PrinterConfig(arabic = ArabicMode.CODE_PAGE), null)
        assertEquals(PrintPayload.Mode.TEXT, on.mode)
        assertTrue(on.chunks.last().contentEquals(pulse))
        assertEquals(0, off.chunks.count { it.contentEquals(pulse) })
    }

    /** البروفايل بيحفظ المفتاح، والبروفايل القديم اللي مالوش المفتاح يفضل مقفول. */
    @Test
    fun the_flag_survives_the_profile_and_old_profiles_stay_off() {
        val saved = PrinterProfileCodec.encode(PrinterConfig(address = "AA:BB:CC:DD:EE:FF", cashDrawer = true))
        assertTrue(PrinterProfileCodec.decode(saved).cashDrawer)
        assertFalse(PrinterProfileCodec.decode(saved).copy(cashDrawer = false).cashDrawer)
        val old = "transport=BLUETOOTH\naddress=AA:BB:CC:DD:EE:FF\nupsideDown=false\nlanguage=ESC_POS"
        assertFalse("بروفايل قديم = مقفول", PrinterProfileCodec.decode(old).cashDrawer)
    }

    /** الأمر ESC/POS بس — باقي اللغات مالهاش نفس الأمر، فالمفتاح بيتشال من الشاشة. */
    @Test
    fun only_escpos_honours_the_drawer() {
        assertTrue(PrintPayload.honoursDrawer(PrinterLanguage.ESC_POS))
        assertFalse(PrintPayload.honoursDrawer(PrinterLanguage.STAR))
        assertFalse(PrintPayload.honoursDrawer(PrinterLanguage.ZPL))
        assertFalse(PrintPayload.honoursDrawer(PrinterLanguage.CPCL))
        assertFalse(PrintPayload.honoursDrawer(PrinterLanguage.BROTHER))
    }
}
