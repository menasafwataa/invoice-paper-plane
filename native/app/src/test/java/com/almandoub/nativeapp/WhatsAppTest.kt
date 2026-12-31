package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **رابط واتساب**: الرقم لازم يطلع بكود الدولة، والنص العربي لازم يعدي مشوّه ولا ناقص.
 */
class WhatsAppTest {

    @Test
    fun a_local_egyptian_number_gets_the_country_code() {
        assertEquals("201000000001", WhatsApp.normalize("01000000001"))
        assertEquals("201000000001", WhatsApp.normalize("+20 100 000 0001"))
        assertEquals("201000000001", WhatsApp.normalize("00201000000001"))
        assertEquals("201000000001", WhatsApp.normalize("0100-000-0001"))
    }

    @Test
    fun a_number_that_already_has_a_country_code_is_left_alone() {
        assertEquals("966500000001", WhatsApp.normalize("966500000001"))
        assertEquals("", WhatsApp.normalize(""))
        assertEquals("", WhatsApp.normalize(null))
    }

    @Test
    fun the_link_carries_the_encoded_text() {
        val link = WhatsApp.link("01000000001", "الحساب عليك 120.00 جنيه")
        assertTrue(link!!.startsWith("https://wa.me/201000000001?text="))
        assertTrue("المسافات بترميز مش +", !link.contains("+"))
        assertTrue("العربي متمش ترميزه", link.contains("%D8"))
    }

    @Test
    fun a_message_without_a_number_has_no_link() {
        assertNull(WhatsApp.link("", "نص"))
        assertNull(WhatsApp.link(null, "نص"))
    }

    @Test
    fun the_reminder_text_carries_the_amount_and_no_promise() {
        val text = WhatsApp.reminderText("شنودة", -6887.0, "محل مينا")
        assertTrue("المبلغ بالقيمة المطلقة", text.contains("6,887.00"))
        assertTrue("اسم المحل", text.contains("محل مينا"))
        assertTrue("مفيش كلمة تهديد", !text.contains("ملزم"))
    }
}
