package com.almandoub.nativeapp.printing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** **كشف طابعة الهاند هيل المدمجة** — Sunmi وiMin من أسماء الجهاز اللي أندرويد بيرجّعها. */
class BuiltInPrinterTest {

    @Test
    fun sunmi_is_detected_however_it_is_written() {
        assertEquals(BuiltInPrinter.Vendor.SUNMI, BuiltInPrinter.vendorOf("Sunmi"))
        assertEquals(BuiltInPrinter.Vendor.SUNMI, BuiltInPrinter.vendorOf("SUNMI", "sunmi", "V2"))
        assertEquals(BuiltInPrinter.Vendor.SUNMI, BuiltInPrinter.vendorOf("Samsung", "Sunmi", "T2"))
    }

    @Test
    fun imin_is_detected_however_it_is_written() {
        assertEquals(BuiltInPrinter.Vendor.IMIN, BuiltInPrinter.vendorOf("iMin"))
        assertEquals(BuiltInPrinter.Vendor.IMIN, BuiltInPrinter.vendorOf("IMIN", "iMin_Technologies"))
        assertEquals(BuiltInPrinter.Vendor.IMIN, BuiltInPrinter.vendorOf(null, "IMin", ""))
    }

    @Test
    fun other_phones_are_none() {
        assertEquals(BuiltInPrinter.Vendor.NONE, BuiltInPrinter.vendorOf("samsung", "Samsung", "SM-A155"))
        assertEquals(BuiltInPrinter.Vendor.NONE, BuiltInPrinter.vendorOf("", null))
        assertEquals(BuiltInPrinter.Vendor.NONE, BuiltInPrinter.vendorOf())
    }

    /** الكشف بيقول «فيه طابعة مدمجة» بس **مش** بيوعد بطباعة مباشرة من غير SDK. */
    @Test
    fun a_handheld_is_reported_as_built_in_but_not_yet_direct() {
        val s = BuiltInPrinter.status("Sunmi", "Sunmi", "V2", "V2s")
        assertTrue(s.builtIn)
        assertFalse("محتاجة SDK الشركة", s.directEscPos)
        assertEquals(BuiltInPrinter.Vendor.SUNMI, s.vendor)
        assertTrue(s.note.contains("Sunmi"))
        assertTrue(s.note.contains("SDK"))

        val none = BuiltInPrinter.status("samsung", "Samsung", "SM-A155", "Galaxy A15")
        assertFalse(none.builtIn)
        assertEquals("", none.note)
    }
}
