package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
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
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.io.FileOutputStream

/**
 * **أيقونات الرئيسية صور مش حروف** (١ يناير ٢٠٢٧).
 *
 * «العهدة» و«المخازن» و«الشيكات» كانوا متعيّنين حروف هندسية (◉ · ▧ · ◫) من خط الجهاز —
 * والتليفون اللي خطه مالوش الشكل ده بيرسم مكانها دايرة/مربع/مستطيل فاضي. دلوقتي أيقونات
 * vector في `res/drawable`، والتست بيتأكد إن الشيب فيها `ImageView` مش حرف.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33], qualifiers = "ar-rEG-w411dp-h891dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HomeIconsTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun settle(times: Int = 40) {
        repeat(times) {
            try { Thread.sleep(60) } catch (e: InterruptedException) {}
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun home(): Activity {
        AndroidDb.reset(ctx)
        val store = AndroidDb.get(ctx)
        store.setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل التجربة", "01000000000")
        store.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 10.0, qty = 5.0))
        return Robolectric.buildActivity(MainActivity::class.java).setup().get()
    }

    private fun views(activity: Activity): List<View> {
        val out = ArrayList<View>()
        fun walk(v: View?) {
            if (v == null) return
            out.add(v)
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(activity.window.decorView)
        return out
    }

    /** **التلاتة أيقونات صور** — والقايمة مافهاش الحروف الهندسية القديمة. */
    @Test
    fun the_three_tiles_show_drawables_not_font_glyphs() {
        val screen = home()
        settle()
        val all = views(screen)
        val texts = all.filterIsInstance<TextView>().map { it.text?.toString().orEmpty() }
        for (glyph in listOf("◫", "▧", "◉")) {
            assertFalse("الحرف $glyph لسه في الشاشة: $texts", texts.any { it.trim() == glyph })
        }
        val described = all.filterIsInstance<ImageView>().map { it.contentDescription?.toString().orEmpty() }
        for (tile in listOf("الشيكات", "المخازن", "العهدة")) {
            assertTrue("أيقونة «$tile» مش صورة: $described", described.contains(tile))
        }
    }

    /** **صورة الرئيسية** للباني — بتتكتب في `/downloads/shot-home-icons.png`. */
    @Test
    fun shoot_the_home_screen() {
        val screen = home()
        settle()
        val view: View = screen.window.decorView
        val width = 1080
        val height = 1800
        view.measure(
            View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, width, height)
        val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(android.graphics.Color.WHITE)
        view.draw(canvas)
        val out = File("/downloads/shot-home-icons.png")
        out.parentFile?.mkdirs()
        FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("SHOT " + out.path + " " + out.length())
        assertTrue("الصورة اتكتبت", out.length() > 0)
    }
}
