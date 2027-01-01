package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import android.view.View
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

/** صورة الرئيسية بمقاس شاشة مينا 720×1604 — للفحص البصري فقط. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33], qualifiers = "ar-rEG-w360dp-h802dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShotHome720 {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun settle(times: Int = 40) {
        repeat(times) {
            try { Thread.sleep(60) } catch (e: InterruptedException) {}
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun findListView(v: View?): android.widget.ListView? {
        if (v == null) return null
        if (v is android.widget.ListView) return v
        if (v is android.view.ViewGroup) for (i in 0 until v.childCount) findListView(v.getChildAt(i))?.let { return it }
        return null
    }

    private fun dump(v: View?, depth: Int) {
        if (v == null || depth > 12) return
        val t = (v as? android.widget.TextView)?.text?.toString()?.take(30)
        println("TREE " + "  ".repeat(depth) + v.javaClass.simpleName + " " + v.width + "x" + v.height + (if (t != null) " [" + t + "]" else ""))
        if (v is android.view.ViewGroup) for (i in 0 until v.childCount) dump(v.getChildAt(i), depth + 1)
    }

    @Test
    fun shoot_720() {
        AndroidDb.reset(ctx)
        val store = AndroidDb.get(ctx)
        store.setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل التجربة", "01000000000")
        store.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 10.0, qty = 5.0))
        val screen: Activity = Robolectric.buildActivity(MainActivity::class.java).setup().visible().get()
        settle()
        val view: View = screen.window.decorView
        settle(10)
        val lv = findListView(view)
        println("SHOT720 listview=" + (lv != null) + " children=" + (lv?.childCount ?: -1) + " adapter=" + (lv?.adapter?.count ?: -1))
        if (lv != null) {
            lv.measure(
                View.MeasureSpec.makeMeasureSpec(720, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1604, View.MeasureSpec.EXACTLY),
            )
            lv.layout(0, 0, 720, 1604)
            settle(5)
            println("SHOT720 after children=" + lv.childCount)
        }
        dump(view, 0)
        val width = if (view.width > 0) view.width else 720
        val height = if (view.height > 0) view.height else 1604
        println("SHOT720 size " + width + "x" + height)
        val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(android.graphics.Color.WHITE)
        // الهيدر جوه القايمة — نرسمه هو نفسه لأن ListView مش بيرسم ولاده في Robolectric
        val header0 = lv?.getChildAt(0)
        if (header0 != null && header0.width > 0 && header0.height > 0) {
            val hb = Bitmap.createBitmap(header0.width, header0.height, Bitmap.Config.ARGB_8888)
            val hc = Canvas(hb)
            hc.drawColor(android.graphics.Color.WHITE)
            header0.draw(hc)
            val f = File("/downloads/shot-home-full-720.png")
            FileOutputStream(f).use { hb.compress(Bitmap.CompressFormat.PNG, 100, it) }
            println("SHOTFULL " + f.path + " " + f.length() + " " + header0.width + "x" + header0.height)
        }
        view.draw(canvas)
        val header = lv?.getChildAt(0)
        println("SHOT720 header=" + (header?.width ?: -1) + "x" + (header?.height ?: -1))
        if (header != null && header.width > 0 && header.height > 0) {
            val loc = IntArray(2)
            lv.getLocationInWindow(loc)
            println("SHOT720 lv at " + loc[0] + "," + loc[1])
            canvas.save()
            canvas.translate(loc[0].toFloat(), loc[1].toFloat())
            header.draw(canvas)
            canvas.restore()
        }
        val out = File("/downloads/shot-home-720.png")
        out.parentFile?.mkdirs()
        FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("SHOT720 " + out.path + " " + out.length())
        assertTrue("الصورة اتكتبت", out.length() > 0)
    }
}
