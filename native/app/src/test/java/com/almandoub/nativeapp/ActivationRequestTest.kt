package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** نص طلب التفعيل: البصمة والمحل والرقم — والفراغ بيتكتب «—» بدل ما يبان سطر مقطوع. */
class ActivationRequestTest {

    @Test
    fun the_message_carries_the_three_things_we_need() {
        val m = ActivationRequest.message("سوبر ماركت النور", "01001234567", "UKSWP-LNF2Q")
        assertTrue(m.contains("UKSWP-LNF2Q"))
        assertTrue(m.contains("سوبر ماركت النور"))
        assertTrue(m.contains("01001234567"))
        // **السطر الرابع**: بيقول الخطوة الجاية من غير وعد بوقت
        assertTrue(m.trimEnd().endsWith("لما تدفع، الكود بيرجعلك على نفس الشات ده."))
        assertTrue(m.startsWith("طلب تفعيل"))
    }

    @Test
    fun missing_name_or_phone_does_not_leave_a_broken_line() {
        val m = ActivationRequest.message("", "", "UKSWP-LNF2Q")
        assertTrue(m.contains("المحل: —"))
        assertTrue(m.contains("الموبايل: —"))
        // خمس سطور: العنوان + البصمة + المحل + الموبايل + سطر «الكود بيرجعلك على نفس الشات»
        assertEquals(5, m.lines().count { it.isNotBlank() })
    }
}
