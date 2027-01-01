package com.almandoub.nativeapp.printing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **رسالة IPP بالبايت** — التشخيص كله بيعتمد على القراءة الصح من رد الطابعة، فلازم تتأكد من
 * غير طابعة حقيقية: الطلب شكله صح، وكود الحالة والنص بيتقروا من الرد، والأكواد بتتترجم بالعربي.
 */
class IppMessageTest {

    private fun response(code: Int, vararg attrs: Pair<String, String>): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        out.write(byteArrayOf(0x02, 0x00, ((code ushr 8) and 0xFF).toByte(), (code and 0xFF).toByte(), 0x00, 0x00, 0x00, 0x01))
        out.write(0x01)
        for ((name, value) in attrs) {
            val n = name.toByteArray(Charsets.US_ASCII)
            val v = value.toByteArray(Charsets.UTF_8)
            out.write(0x41)
            out.write((n.size ushr 8) and 0xFF)
            out.write(n.size and 0xFF)
            out.write(n)
            out.write((v.size ushr 8) and 0xFF)
            out.write(v.size and 0xFF)
            out.write(v)
        }
        out.write(0x03)
        return out.toByteArray()
    }

    @Test
    fun the_request_is_a_print_job_with_the_pdf_attached() {
        val pdf = "%PDF-1.4 test".toByteArray(Charsets.US_ASCII)
        val body = IppMessage.request("ipp://192.168.1.20:631/ipp/print", "invoice-1", pdf)
        // نسخة ٢٫٠ · Print-Job · رقم الطلب ١
        assertEquals(0x02, body[0].toInt())
        assertEquals(0x00, body[1].toInt())
        assertEquals(0x00, body[2].toInt())
        assertEquals(0x02, body[3].toInt())
        assertEquals(0x01, body[7].toInt())
        val text = String(body, Charsets.ISO_8859_1)
        assertTrue(text.contains("attributes-charset"))
        assertTrue(text.contains("utf-8"))
        assertTrue(text.contains("printer-uri"))
        assertTrue(text.contains("ipp://192.168.1.20:631/ipp/print"))
        assertTrue(text.contains("document-format"))
        assertTrue(text.contains("application/pdf"))
        assertTrue(text.contains("job-name"))
        assertTrue(text.contains("invoice-1"))
        // الورقة نفسها في آخر الطلب زي ما هي
        assertTrue(text.endsWith("%PDF-1.4 test"))
    }

    @Test
    fun a_successful_reply_is_status_zero() {
        val reply = response(0x0000, "status-message" to "ready")
        assertEquals(0, IppMessage.statusCode(reply))
        assertEquals("ready", IppMessage.attribute(reply, "status-message"))
        assertEquals("تم بنجاح", IppMessage.explain(0))
    }

    /** الطابعة مش بتقبل PDF — أشهر سبب فشل، ولازم يتقال للمندوب بالعربي. */
    @Test
    fun a_printer_that_refuses_pdf_is_explained() {
        val reply = response(0x0409, "status-message" to "Unsupported document-format")
        assertEquals(0x0409, IppMessage.statusCode(reply))
        assertEquals("Unsupported document-format", IppMessage.attribute(reply, "status-message"))
        assertTrue(IppMessage.explain(0x0409).contains("PDF"))
    }

    @Test
    fun attributes_are_read_by_name_and_unknown_ones_are_skipped() {
        val reply = response(
            0x0502,
            "attributes-charset" to "utf-8",
            "job-state-reasons" to "media-empty",
            "status-message" to "printer not available",
        )
        assertEquals("media-empty", IppMessage.attribute(reply, "job-state-reasons"))
        assertEquals("printer not available", IppMessage.attribute(reply, "status-message"))
        assertEquals("", IppMessage.attribute(reply, "nope"))
        assertTrue(IppMessage.explain(0x0502).contains("مش متاحة"))
    }

    @Test
    fun a_truncated_reply_does_not_crash_the_screen() {
        assertEquals(-1, IppMessage.statusCode(ByteArray(2)))
        assertEquals("", IppMessage.attribute(ByteArray(3), "status-message"))
        assertTrue(IppMessage.explain(0x9999).contains("IPP"))
    }
}
