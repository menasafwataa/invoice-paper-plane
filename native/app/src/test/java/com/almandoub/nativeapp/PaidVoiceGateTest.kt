package com.almandoub.nativeapp

import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **الأمر الصوتي مدفوع** — نفس قاعدة الباركود (قرار مينا، ١ يناير ٢٠٢٧): «قراءة الباركود
 * والأمر الصوتي هيكونوا في النسخة المدفوعة».
 *
 * البوابة واحدة ([PaidFeatures.blocked]) — مفيش بوابة تانية للصوت، عشان أي ميزة جديدة تتحكم
 * من نفس المكان.
 */
class PaidVoiceGateTest {

    private fun gate(paid: Boolean): String? =
        PaidFeatures.blocked(PaidFeature.VOICE_ORDER, paid, roleAllows = true)

    @Test
    fun not_activated_says_the_feature_needs_activation() {
        val message = gate(paid = false)
        assertTrue("لازم ترجع رسالة منع", message != null)
        assertTrue("الرسالة بتقول إنها مدفوعة", message!!.contains("النسخة المدفوعة"))
        assertTrue("وبتقول إيه الميزة", message.contains("الأمر الصوتي"))
        assertTrue("وبتقول تعمل إيه", message.contains("فعّل"))
    }

    @Test
    fun activated_lets_the_voice_order_through() {
        assertNull(gate(paid = true))
    }

    /** **التحديث ما يفتحهاش مجانًا**: مفيش شرط دور بيتخطاها — الدفع هو الحكم. */
    @Test
    fun the_voice_order_has_no_role_exception() {
        assertTrue("الأمر الصوتي مالوش صلاحية دور", !PaidFeature.VOICE_ORDER.needsRole)
        assertTrue(
            "حتى لو الدور مفتوح، من غير دفع ممنوع",
            PaidFeatures.blocked(PaidFeature.VOICE_ORDER, paid = false, roleAllows = true) != null,
        )
    }

    /** الميزة ليها مفتاح خاص بيها — التفعيل بيتحسب عليها لوحدها. */
    @Test
    fun the_voice_order_has_its_own_key() {
        assertTrue(PaidFeature.VOICE_ORDER.key.isNotEmpty())
        assertTrue(PaidFeature.VOICE_ORDER.key != PaidFeature.BARCODE_SCAN.key)
    }
}
