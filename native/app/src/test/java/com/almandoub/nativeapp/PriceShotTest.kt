package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import android.view.View
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowDialog
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

/** صورة من ديالوج «استعلام السعر» على بيانات مينا الحقيقية. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33], qualifiers = "ar-rEG-w411dp-h891dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PriceShotTest {
    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun settle(times: Int = 30) {
        repeat(times) {
            try { Thread.sleep(50) } catch (e: InterruptedException) {}
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun shootView(view: View, name: String, width: Int = 1080, height: Int = 1500) {
        settle()
        view.measure(
            View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, width, height)
        val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(android.graphics.Color.WHITE)
        view.draw(canvas)
        val out = RealData.require("/downloads/shot-$name.png")
        FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("SHOT " + out.path + " " + out.length())
    }

    @Test
    fun price_dialog() {
        AndroidDb.reset(ctx)
        val store = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use { store.importBackup(it) }
        store.setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل مينا", "01000000000")

        var best: BackupStore.ItemRow? = null
        var bestCount = 0
        for (it in store.itemsPage(0, 5000, null)) {
            val c = store.purchaseCount(it.id)
            if (c > bestCount) { bestCount = c; best = it }
        }
        val item = best ?: store.itemsPage(0, 1, null).first()
        println("PICKED " + item.name + " purchases=" + bestCount)

        val activity: Activity = Robolectric.buildActivity(
            ItemActivity::class.java,
            android.content.Intent(ctx, ItemActivity::class.java).putExtra("id", item.id),
        ).setup().get()
        val m = ItemActivity::class.java.getDeclaredMethod("showPriceQuery", String::class.java, String::class.java)
        m.isAccessible = true
        m.invoke(activity, item.id, item.name)
        settle()
        val dialog = ShadowDialog.getLatestDialog()
        shootView(dialog.window!!.decorView, "price-dialog", height = 1700)
    }
}
