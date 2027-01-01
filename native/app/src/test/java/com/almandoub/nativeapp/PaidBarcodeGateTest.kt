package com.almandoub.nativeapp

import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **المسح بالكاميرا ميزة مدفوعة** (قرار مينا، ١ يناير ٢٠٢٧): الزرار بيفضل ظاهر في النسخة
 * المجانية، والمنع برسالة بتقول إنها محتاجة تفعيل — مش بإخفاء الزرار.
 *
 * البوابة واحدة ([PaidFeatures.blocked]) — مفيش بوابة تانية للباركود، عشان أي ميزة جديدة
 * تتحكم من نفس المكان.
 */
class PaidBarcodeGateTest {

    private fun gate(paid: Boolean): String? =
        PaidFeatures.blocked(PaidFeature.BARCODE_SCAN, paid, roleAllows = true)

    @Test
    fun not_activated_says_the_feature_needs_activation() {
        val message = gate(paid = false)
        assertTrue("لازم ترجع رسالة منع", message != null)
        assertTrue("الرسالة بتقول إنها مدفوعة", message!!.contains("النسخة المدفوعة"))
        assertTrue("وبتقول إيه الميزة", message.contains("الباركود"))
        assertTrue("وبتقول تعمل إيه", message.contains("فعّل"))
    }

    @Test
    fun activated_lets_the_scan_through() {
        assertNull(gate(paid = true))
    }

    /** **التحديث ما يفتحهاش مجانًا**: مفيش شرط دور بيتخطاها — الدفع هو الحكم. */
    @Test
    fun the_barcode_has_no_role_exception() {
        assertTrue("الباركود مالوش صلاحية دور", !PaidFeature.BARCODE_SCAN.needsRole)
        assertTrue("حتى لو الدور مفتوح، من غير دفع ممنوع",
            PaidFeatures.blocked(PaidFeature.BARCODE_SCAN, paid = false, roleAllows = true) != null)

    }
}
