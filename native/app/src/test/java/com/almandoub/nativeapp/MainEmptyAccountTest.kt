package com.almandoub.nativeapp

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.io.FileOutputStream

/**
 * **حساب فاضي: الجريد يبان والرسالة تبقى سطر** (٢ يناير ٢٠٢٧).
 *
 * العيب: رسالة «مفيش فواتير لسه» كانت بتتضاف لـ`root` بارتفاع 0 ووزن 1، فبتاخد نص الشاشة
 * وتحزق الجريد (٢٢ بلاطة = هيدر القايمة) تحت الأوضة — مينا على حساب فاضي ما شافش البلاطات
 * خالص وسأل «فين الرئيسية». التست ده بيفتح الشاشة على قاعدة فاضية، بيتأكد إن البلاطات اتبنت
 * وظهرت، وإن الرسالة سطر صغير مش نص الشاشة، وبيكتب صورة PNG للدليل البصري.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MainEmptyAccountTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun field(a: MainActivity, name: String): Any? {
        val f = MainActivity::class.java.getDeclaredField(name)
        f.isAccessible = true
        return f.get(a)
    }

    private fun pump(timeoutMs: Long = 15000, cond: () -> Boolean) {
        val looper = shadowOf(Looper.getMainLooper())
        val end = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < end) {
            looper.idle()
            if (cond()) return
            Thread.sleep(20)
        }
        looper.idle()
    }

    private fun shot(view: View, path: String, w: Int = 720, h: Int = 1604) {
        view.measure(
            View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, w, h)
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(android.graphics.Color.WHITE)
        view.draw(canvas)
        val out = File(path)
        out.parentFile?.mkdirs()
        FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("SHOT " + out.path + " " + out.length())
        assertTrue("الصورة اتكتبت", out.length() > 0)
    }

    @Test
    fun empty_account_still_shows_the_grid() {
        TestState.resetRole(ctx)
        TestState.resetLicense(ctx)
        TestState.freshDatabase(ctx)
        // **أول فتح عدّى**: من غيرها `MainActivity` بتروح لشاشة «أول فتح» وما بتبنيش الشاشة.
        ctx.getSharedPreferences("almandoub-native-prefs", Context.MODE_PRIVATE)
            .edit().putBoolean("first_open_done", true).commit()

        val a = Robolectric.buildActivity(MainActivity::class.java).create().get()
        pump {
            val box = field(a, "tilesBox") as? ViewGroup
            (box?.childCount ?: 0) > 0 && ((field(a, "empty") as TextView).text?.isNotEmpty() == true)
        }

        val box = field(a, "tilesBox") as ViewGroup
        assertTrue("البلاطات اتبنت", box.childCount > 0)

        // الشاشة كلها متقاسة ومترسومة، وبعدها بنقيس
        val decor = a.window.decorView
        shot(decor, "/downloads/shot-main-empty.png")

        val empty = field(a, "empty") as TextView
        assertTrue("الرسالة ظاهرة على حساب فاضي", empty.visibility == View.VISIBLE)
        assertTrue("نص الرسالة", empty.text.contains("مفيش فواتير لسه"))
        assertTrue("الرسالة سطر مش نص الشاشة (${empty.height}px من 1604)", empty.height in 1..300)
        assertTrue("الجريد واخد مساحة (${box.height}px)", box.height > 200)

        // **الشريط السفلي ٦ عناصر** بالترتيب اللي مينا اختاره (٢ يناير ٢٠٢٧).
        val labels = ArrayList<String>()
        fun walk(v: View) {
            if (v is TextView) {
                val t = v.text?.toString().orEmpty()
                if (t.isNotEmpty()) labels.add(t)
            }
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(decor)
        val expectedDock = listOf("الرئيسية", "الفواتير", "المخزون", "الحسابات", "التقارير", "الإعدادات")
        // الشريط آخر الشاشة، فبناخد آخر ظهور لكل اسم (نفس الأسماء موجودة في البلاطات فوق).
        val positions = expectedDock.map { labels.lastIndexOf(it) }
        assertTrue("عناصر الشريط موجودة: $positions", positions.none { it < 0 })
        assertTrue("ترتيب الشريط: $positions", positions == positions.sorted())
    }
}
