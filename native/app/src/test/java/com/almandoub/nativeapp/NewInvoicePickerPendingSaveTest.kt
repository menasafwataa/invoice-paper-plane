package com.almandoub.nativeapp

import android.content.Context
import android.os.Looper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlertDialog
import org.robolectric.shadows.ShadowToast

/**
 * **المنتقي ما بيحجزش حفظ** (٢ يناير ٢٠٢٧).
 *
 * `dbReady()` كانت بتحجز `pendingSave = true` كأثر جانبي، وهي نفس الحارس اللي «اختر» و«أضف
 * صنف» بيستخدموه. دوسة على «اختر» قبل ما القاعدة تجهز = مفيش منتقي، مفيش رسالة، **وحفظ محجوز**
 * — فلما القاعدة تجهز `save()` بتتنفذ لوحدها وتطلع «الفاتورة مالهاش أصناف» من غير ما حد داس
 * حفظ. التست بيمسك القاعدة مقفولة، يدوس «اختر»، ويتأكد: مفيش حفظ محجوز، فيه رسالة، وبعد ما
 * القاعدة تفتح مفيش أي نافذة ومفيش أي فاتورة اتكتبت.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class NewInvoicePickerPendingSaveTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun pump(timeoutMs: Long = 8000, cond: () -> Boolean) {
        val looper = shadowOf(Looper.getMainLooper())
        val end = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < end) {
            looper.idle()
            if (cond()) return
            Thread.sleep(20)
        }
        looper.idle()
    }

    private fun boolField(a: NewInvoiceActivity, name: String): Boolean {
        val f = NewInvoiceActivity::class.java.getDeclaredField(name)
        f.isAccessible = true
        return f.getBoolean(a)
    }

    @Test
    fun picker_before_database_ready_does_not_reserve_a_save() {
        TestState.freshDatabase(ctx)
        var activity: NewInvoiceActivity? = null
        synchronized(AndroidDb) {
            activity = Robolectric.buildActivity(NewInvoiceActivity::class.java).create().get()
            val a = activity!!
            val pick = NewInvoiceActivity::class.java.getDeclaredMethod("pickParty")
            pick.isAccessible = true
            pick.invoke(a)
            assertEquals("المنتقي مش بيحجز حفظ", false, boolField(a, "pendingSave"))
            assertTrue(
                "لازم تطلع رسالة إن القاعدة لسه بتفتح",
                ShadowToast.getTextOfLatestToast()?.contains("لسه بتفتح") == true,
            )
        }
        pump { AndroidDb.peek() != null }
        shadowOf(Looper.getMainLooper()).idle()
        assertNull(
            "مفيش «الفاتورة مالهاش أصناف» من غير ما حد يدوس حفظ",
            ShadowAlertDialog.getLatestAlertDialog(),
        )
        assertEquals("مفيش فاتورة اتكتبت", 0, AndroidDb.peek()!!.countInvoices())
    }
}
