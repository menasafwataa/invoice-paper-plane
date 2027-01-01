package com.almandoub.nativeapp.printing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **جدول الموديلات**: كل موديل بيرجّع البروتوكول والعرض والكثافة الصح، و«مش عارف» بيرجّع
 * ESC/POS ٥٨ مم زي الافتراضي القديم بالحرف.
 */
class PrinterModelsTest {

    @Test
    fun the_unknown_option_is_escpos_on_58mm() {
        val c = PrinterModels.apply(PrinterConfig(width = PaperWidth.MM80), PrinterModels.UNKNOWN)
        assertEquals(PrinterLanguage.ESC_POS, c.language)
        assertEquals(PaperWidth.MM58, c.width)
        assertEquals(384, c.dotsSafe)
        assertEquals(PrintDensity.DEFAULT, c.density)
    }

    /** كل موديل في الجدول: العرض بالنقاط والبروتوكول والكثافة = اللي مكتوب في الجدول. */
    @Test
    fun every_model_gives_its_own_width_protocol_and_density() {
        assertTrue("الجدول مش فاضي", PrinterModels.ALL.isNotEmpty())
        for (m in PrinterModels.ALL) {
            val c = PrinterModels.apply(PrinterConfig(), m)
            assertEquals(m.id + " · عرض", m.dotsValue, c.dotsSafe)
            assertEquals(m.id + " · بروتوكول", m.language, c.language)
            assertEquals(m.id + " · كثافة", m.density, c.density)
            assertEquals(m.id + " · حرارية", DeviceClass.THERMAL, c.device)
            assertTrue(m.id + " · علامة الشاشة", PrinterModels.matches(c, m))
        }
    }

    @Test
    fun the_popular_models_carry_the_right_paper_width() {
        fun dotsOf(id: String) = PrinterModels.apply(PrinterConfig(), PrinterModels.ALL.first { it.id == id }).dotsSafe
        assertEquals("Xprinter XP-58", 384, dotsOf("xprinter-xp58"))
        assertEquals("Xprinter XP-80", 576, dotsOf("xprinter-xp80"))
        assertEquals("Xprinter XP-N160", 576, dotsOf("xprinter-xpn160"))
        assertEquals("Gprinter GP-58", 384, dotsOf("gprinter-gp58"))
        assertEquals("Gprinter GP-80", 576, dotsOf("gprinter-gp80"))
        assertEquals("Goojprt PT-210", 384, dotsOf("goojprt-pt210"))
        assertEquals("RPP-80", 576, dotsOf("rpp-80"))
        assertEquals("Epson T20", 384, dotsOf("epson-tm20"))
        assertEquals("Epson T88", 576, dotsOf("epson-tm88"))
        assertEquals("Star TSP100", 576, dotsOf("star-tsp100"))
        assertEquals("Star SM-L200", 384, dotsOf("star-sml200"))
        assertEquals("Zebra ZQ", 576, dotsOf("zebra-zq"))
        assertEquals("Brother QL ٦٢ مم", 696, dotsOf("brother-ql"))
    }

    @Test
    fun the_protocol_is_the_model_protocol() {
        fun lang(id: String) = PrinterModels.ALL.first { it.id == id }.language
        assertEquals(PrinterLanguage.ESC_POS, lang("xprinter-xp80"))
        assertEquals(PrinterLanguage.STAR, lang("star-tsp100"))
        assertEquals(PrinterLanguage.CPCL, lang("zebra-zq"))
        assertEquals(PrinterLanguage.ZPL, lang("zebra-zd"))
        assertEquals(PrinterLanguage.BROTHER, lang("brother-ql"))
    }

    /** الاسم على البلوتوث/الشبكة بيوصل للموديل الصح، واللي مش معروف بيرجع «مش عارف». */
    @Test
    fun a_printer_name_finds_its_model() {
        assertEquals("xprinter-xp80", PrinterModels.guess("Xprinter XP-80C").id)
        assertEquals("xprinter-xpn160", PrinterModels.guess("XP-N160II").id)
        assertEquals("gprinter-gp58", PrinterModels.guess("GP-58MBT").id)
        assertEquals("star-tsp100", PrinterModels.guess("Star TSP100 futurePRNT").id)
        assertEquals("zebra-zq", PrinterModels.guess("Zebra ZQ521").id)
        assertEquals("brother-ql", PrinterModels.guess("Brother QL-820NWB").id)
        assertEquals("موديل مجهول = مش عارف", PrinterModels.UNKNOWN.id, PrinterModels.guess("TP-Link Something").id)
        assertEquals("اسم فاضي = مش عارف", PrinterModels.UNKNOWN.id, PrinterModels.guess("").id)
    }

    @Test
    fun ids_are_unique_and_every_brand_is_listed() {
        val ids = PrinterModels.ALL.map { it.id }
        assertEquals(ids.size, ids.toSet().size)
        val brands = PrinterModels.byBrand().map { it.first }
        for (b in listOf("Xprinter", "Gprinter", "Goojprt", "RPP", "Epson TM", "Star", "Zebra", "Brother")) {
            assertTrue("ماركة ناقصة: " + b, brands.contains(b))
        }
    }
}
