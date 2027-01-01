package com.almandoub.nativeapp.printing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **عيب ٥٠**: «اتطبعت ✓» ممنوعة من غير دليل على ورق.
 *
 * المسار الخام (منفذ ٩١٠٠) بيرجّع `ok = true` برسالة أمينة، والشاشة كانت بتقول «اتطبعت ✓» على
 * `ok` لوحده — فالمندوب كان بيثق في ورق مش موجود. دلوقتي التأكيد للـIPP بس.
 */
class SheetPrintCopyTest {

    @Test
    fun a_raw_port_send_never_says_printed() {
        val raw = IppClient.Sent(
            ok = true,
            message = "اتبعتت على المنفذ 9100 — اتأكد من الورق. لو مطلعش ورق، الطابعة مش بتقبل PDF على المنفذ ده.",
            via = "RAW",
        )
        val toast = SheetPrintCopy.toastFor(raw)
        assertEquals("رسالة الإرسال بالحرف", raw.message, toast)
        assertNotEquals(SheetPrintCopy.PRINTED, toast)
        assertTrue("محتاجة قراءة", SheetPrintCopy.needsReading(raw))
    }

    @Test
    fun only_an_ipp_job_the_printer_answered_says_printed() {
        val ipp = IppClient.Sent(ok = true, message = "اتطبعت على الطابعة", via = "IPP", confirmed = true)
        assertEquals(SheetPrintCopy.PRINTED, SheetPrintCopy.toastFor(ipp))
        assertFalse("مش محتاجة قراءة", SheetPrintCopy.needsReading(ipp))
    }

    @Test
    fun a_failure_has_no_toast_at_all() {
        val failed = IppClient.Sent(ok = false, message = "مش قادر أوصل للطابعة")
        assertNull(SheetPrintCopy.toastFor(failed))
        assertFalse(SheetPrintCopy.needsReading(failed))
    }

    /** الورق الحراري كمان: مفيش تأكيد من الطابعة = «اتبعتت للطابعة» مش «اتطبعت». */
    @Test
    fun the_thermal_path_never_claims_printed_without_confirmation() {
        assertEquals(SheetPrintCopy.SENT, SheetPrintCopy.thermalToastFor(ok = true, confirmed = false))
        assertNotEquals(SheetPrintCopy.PRINTED, SheetPrintCopy.thermalToastFor(ok = true, confirmed = false))
        assertEquals(SheetPrintCopy.PRINTED, SheetPrintCopy.thermalToastFor(ok = true, confirmed = true))
        assertNull("الفشل مالوش توست", SheetPrintCopy.thermalToastFor(ok = false, confirmed = false))
    }
}
