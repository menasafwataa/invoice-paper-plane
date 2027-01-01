package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * **فشل فتح القاعدة ما يبقاش حفظ صامت ميت** (٢ يناير ٢٠٢٧).
 *
 * العيب: `AndroidDb.getAsync` كان بيمسك أي خطأ ويرجّع null من غير ما ينادي أي callback، وشاشة
 * الفاتورة مفيهاش فرع خطأ — المستخدم يكتب ويحفظ، `save()` تلاقي القاعدة مش جاهزة وترجع ساكتة،
 * ومفيش مسودة ومفيش رسالة. التست ده بيكسر القاعدة عمدًا ويتأكد إن الرسالة بتبان، وإن
 * «إعادة المحاولة» بترجّع الشاشة شغالة على قاعدة سليمة.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class NewInvoiceDbOpenErrorTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()
    private fun dbFile() = ctx.getDatabasePath("almandoub-native.db")

    private fun allViews(root: View, out: MutableList<View> = ArrayList()): MutableList<View> {
        out.add(root)
        if (root is ViewGroup) for (i in 0 until root.childCount) allViews(root.getChildAt(i), out)
        return out
    }

    private fun isVisible(v: View): Boolean {
        var cur: View? = v
        while (cur != null) {
            if (cur.visibility != View.VISIBLE) return false
            cur = cur.parent as? View
        }
        return true
    }

    /** كل النص الظاهر على الشاشة — بنقراه من الشجرة نفسها، مش من متغيرات الشاشة. */
    private fun visibleText(a: Activity): String =
        allViews(a.window.decorView)
            .filterIsInstance<TextView>()
            .filter { isVisible(it) }
            .joinToString("\n") { it.text?.toString().orEmpty() }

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

    @Test
    fun open_failure_is_shown_and_retry_recovers() {
        TestState.freshDatabase(ctx)
        dbFile().parentFile?.mkdirs()
        dbFile().writeText("this is not a database at all")

        val controller = Robolectric.buildActivity(NewInvoiceActivity::class.java).create()
        val a = controller.get()
        pump { visibleText(a).contains("الحفظ مش هيشتغل") }
        assertTrue("رسالة فشل الفتح لازم تبان على الشاشة", visibleText(a).contains("الحفظ مش هيشتغل"))
        assertTrue("القاعدة التالفة ما تتمسحش", dbFile().exists())

        // قاعدة سليمة، وبعدين «إعادة المحاولة»
        dbFile().delete()
        val retry = allViews(a.window.decorView).filterIsInstance<TextView>()
            .firstOrNull { it.text?.toString() == "إعادة المحاولة" }
        assertTrue("زرار إعادة المحاولة لازم يكون على الشاشة", retry != null)
        retry!!.performClick()
        pump { AndroidDb.peek() != null }
        assertTrue("إعادة المحاولة لازم تفتح القاعدة", AndroidDb.peek() != null)
        pump { !visibleText(a).contains("الحفظ مش هيشتغل") }
        assertFalse("الرسالة تتشال بعد ما القاعدة تفتح", visibleText(a).contains("الحفظ مش هيشتغل"))
    }
}
