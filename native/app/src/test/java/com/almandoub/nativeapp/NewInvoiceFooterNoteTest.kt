package com.almandoub.nativeapp

import android.content.Context
import android.os.Looper
import android.widget.EditText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * **الملاحظة الافتراضية ما بتمسحش كلام المستخدم** (٢ يناير ٢٠٢٧).
 *
 * القاعدة بتفتح بعد ما الشاشة تترسم بـ٣٣٥ مللي–٥٫٣ ثانية، والملاحظة الافتراضية كانت بتتحط
 * في الـcallback **بلا شرط** — أي كلام اتكتب في الفترة دي كان بيتمسح. التست بيمسك القاعدة
 * قبل ما تفتح (بيحجز قفل `AndroidDb`)، بيكتب في الملاحظة، وبعدين بيسيبها تفتح ويتأكد إن
 * الكلام لسه مكانه — وفي نفس الوقت إن الافتراضي بيتحط لما الخانة تبقى فاضية.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class NewInvoiceFooterNoteTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun field(a: NewInvoiceActivity, name: String): Any? {
        val f = NewInvoiceActivity::class.java.getDeclaredField(name)
        f.isAccessible = true
        return f.get(a)
    }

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

    /** قاعدة فيها ملاحظة افتراضية للشركة، ومقفولة — عشان الشاشة تفتحها في الخلفية. */
    private fun seedCompanyNote() {
        TestState.freshDatabase(ctx)
        val store = AndroidDb.get(ctx)
        store.setAppSetting(InvoiceFooterNote.SETTING_KEY, "ملاحظة الشركة")
        AndroidDb.closeCurrent()
    }

    @Test
    fun typed_note_survives_database_open() {
        seedCompanyNote()
        var activity: NewInvoiceActivity? = null
        synchronized(AndroidDb) {
            activity = Robolectric.buildActivity(NewInvoiceActivity::class.java).create().get()
            val footer = field(activity!!, "footerNote") as EditText
            footer.setText("كلام المستخدم")
            assertNull("التست بيفترض إن القاعدة بتفتح بعد الكتابة", AndroidDb.peek())
        }
        pump { AndroidDb.peek() != null }
        shadowOf(Looper.getMainLooper()).idle()
        val footer = field(activity!!, "footerNote") as EditText
        assertEquals("كلام المستخدم", footer.text.toString())
    }

    @Test
    fun default_note_is_applied_when_box_is_empty() {
        seedCompanyNote()
        var activity: NewInvoiceActivity? = null
        synchronized(AndroidDb) {
            activity = Robolectric.buildActivity(NewInvoiceActivity::class.java).create().get()
            val footer = field(activity!!, "footerNote") as EditText
            assertEquals("", footer.text.toString())
        }
        pump { AndroidDb.peek() != null }
        pump { (field(activity!!, "footerNote") as EditText).text.toString().isNotEmpty() }
        assertEquals("ملاحظة الشركة", (field(activity!!, "footerNote") as EditText).text.toString())
    }
}
