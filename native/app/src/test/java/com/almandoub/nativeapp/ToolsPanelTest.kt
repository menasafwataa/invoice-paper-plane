package com.almandoub.nativeapp

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.io.FileOutputStream

/**
 * **لوحة «أدوات»** (٢ يناير ٢٠٢٧): ست خانات في شبكة ٣×٢ — حاسبة · طباعة · PDF · ملاحظة ·
 * استعلام سعر · نسخ لفاتورة — الطباعة والـPDF منفصلين، واللوحة بتطلع من تحت.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ToolsPanelTest {

    init { EncryptedDb.forcePlainForTests = true }

    private fun openPanel(a: NewInvoiceActivity): FrameLayout {
        val m = NewInvoiceActivity::class.java.getDeclaredMethod("showToolsPanel")
        m.isAccessible = true
        m.invoke(a)
        val decor = a.window.decorView as ViewGroup
        for (i in 0 until decor.childCount) {
            val child = decor.getChildAt(i)
            if (child is FrameLayout) {
                val texts = ArrayList<String>()
                fun walk(v: View) {
                    if (v is TextView) texts.add(v.text?.toString().orEmpty())
                    if (v is ViewGroup) for (k in 0 until v.childCount) walk(v.getChildAt(k))
                }
                walk(child)
                if (texts.contains("أدوات")) return child
            }
        }
        throw AssertionError("لوحة الأدوات ما فتحتش")
    }

    @Test
    fun tools_panel_is_a_3x2_sheet_with_six_cells() {
        val a = Robolectric.buildActivity(NewInvoiceActivity::class.java).create().get()
        val overlay = openPanel(a)
        val panel = overlay.getChildAt(0) as ViewGroup

        // اللوحة ملزوقة تحت
        val lp = panel.layoutParams as FrameLayout.LayoutParams
        assertEquals("اللوحة بتطلع من تحت", Gravity.BOTTOM, lp.gravity)

        // الخانات الست بترتيبها
        val labels = ArrayList<String>()
        fun walk(v: View) {
            if (v is TextView) {
                val t = v.text?.toString().orEmpty()
                if (t.isNotEmpty()) labels.add(t)
            }
            if (v is ViewGroup) for (k in 0 until v.childCount) walk(v.getChildAt(k))
        }
        walk(panel)
        val expected = listOf("حاسبة", "طباعة", "PDF", "ملاحظة", "استعلام سعر", "نسخ لفاتورة")
        val idx = expected.map { labels.indexOf(it) }
        assertTrue("كل الخانات موجودة: $idx", idx.none { it < 0 })
        assertEquals("الترتيب: $idx", idx.sorted(), idx)
        assertTrue("الطباعة والـPDF منفصلين", labels.count { it == "PDF" } == 1 && labels.count { it == "طباعة" } == 1)

        // الصفوف: ٣ صفوف في اللوحة (مقبض + عنوان + صفّين) — صفّين أدوات بالظبط
        var toolRows = 0
        for (k in 0 until panel.childCount) {
            val row = panel.getChildAt(k) as? ViewGroup ?: continue
            val names = ArrayList<String>()
            for (c in 0 until row.childCount) {
                val cell = row.getChildAt(c) as? ViewGroup ?: continue
                for (x in 0 until cell.childCount) {
                    val t = cell.getChildAt(x)
                    if (t is TextView) names.add(t.text?.toString().orEmpty())
                }
            }
            if (names.any { expected.contains(it) }) toolRows++
        }
        assertEquals("صفّين أدوات (٣×٢)", 2, toolRows)
        assertNotNull(overlay)

        val decor = a.window.decorView
        val w = 720; val h = 1604
        decor.measure(
            View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY),
        )
        decor.layout(0, 0, w, h)
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(android.graphics.Color.WHITE)
        decor.draw(canvas)
        val out = File("/downloads/shot-tools-panel.png")
        out.parentFile?.mkdirs()
        FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("SHOT " + out.path + " " + out.length())
        assertTrue("الصورة اتكتبت", out.length() > 0)
    }
}
