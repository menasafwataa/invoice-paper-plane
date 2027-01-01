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
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

/**
 * صور للأولويات ١ و٢ من تقرير الثيم: الفلوس بصيغة واحدة (`6,240.00`) والأرقام معزولة LTR.
 * البيانات حقيقية: ملف مينا اللي رفعه على درايف (نسخة «احفظ الفواتير»)، مش أرقام مزوّرة.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33], qualifiers = "ar-rEG-w411dp-h891dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShotsP12Test {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun importReal() {
        AndroidDb.reset(ctx)
        val json = RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")
        val hafez = RealData.require("/downloads/hafez.db")
        when {
            json.exists() -> FileInputStream(json).use { AndroidDb.get(ctx).importBackup(it) }
            hafez.exists() -> AndroidDb.importHafezStaged(ctx, hafez, onProgress = { println("IMP " + it) })
            else -> error("مفيش ملف بيانات في /downloads")
        }
    }

    private fun settle(times: Int = 40) {
        repeat(times) {
            try { Thread.sleep(60) } catch (e: InterruptedException) {}
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun shoot(activity: Activity, name: String, height: Int = 1800) {
        settle()
        val view: View = activity.window.decorView
        view.measure(
            View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, 1080, height)
        val bmp = Bitmap.createBitmap(1080, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(android.graphics.Color.WHITE)
        view.draw(canvas)
        val out = RealData.require("/downloads/shot-$name.png")
        FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("SHOT " + out.path + " " + out.length())
    }

    @Test
    fun p12() {
        val t0 = System.currentTimeMillis()
        importReal()
        println("IMPORT_MS " + (System.currentTimeMillis() - t0))
        val store = AndroidDb.get(ctx)
        println("COUNTS invoices=" + store.countInvoices())
        store.setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل مينا", "01000000000")
        // رخصة مدفوعة لحد تاريخ حقيقي: عشان التاريخ يبان في الإعدادات ويتأكد إنه معزول.
        // **ترخيص للعرض بس**: بنحقن تحقق مزيّف للكود ده (نفس فكرة BarcodeScanGateTest) — الترخيص
        // الحقيقي بيتحقق بالتوقيع كل مرة، والاسكرين شوت محتاج حالة «مدفوع» عشان يبان تاريخها.
        val device = StoreInfo.deviceFingerprint(ctx)
        LicenseStore.verifier = { code, d, today ->
            if (code == "V2.201000000000.2027-12-06.SHOTS" && d == device) {
                License.Result.Ok(License.License(code, "2027-12-06", "201000000000", d))
            } else {
                License.Result.Bad("الكود غلط أو متعدّل.")
            }
        }
        StoreInfo.saveLicense(ctx, "V2.201000000000.2027-12-06.SHOTS", "2027-12-06", "201000000000", device)

        val list = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        shoot(list, "p12-1-invoices")

        val first = store.pageInvoices(0, 200, null).firstOrNull { it.linesCount > 0 }
            ?: store.pageInvoices(0, 1, null).first()
        println("PICKED " + first.number + " total=" + first.total + " lines=" + first.linesCount)
        val invoice = Robolectric.buildActivity(
            InvoiceActivity::class.java,
            android.content.Intent(ctx, InvoiceActivity::class.java).putExtra("id", first.id),
        ).setup().get()
        shoot(invoice, "p12-2-invoice", height = 2200)

        val parties = Robolectric.buildActivity(PartiesActivity::class.java).setup().get()
        shoot(parties, "p12-3-parties")

        val vouchers = Robolectric.buildActivity(VouchersActivity::class.java).setup().get()
        shoot(vouchers, "p12-4-vouchers", height = 1600)

        val settings = Robolectric.buildActivity(SettingsActivity::class.java).setup().get()
        shoot(settings, "p12-5-settings", height = 2200)

        val team = Robolectric.buildActivity(TeamActivity::class.java).setup().get()
        shoot(team, "p12-6-team", height = 1200)

        val item = store.itemsPage(0, 50, null).firstOrNull { it.onHand > 0 } ?: store.itemsPage(0, 1, null).first()
        val itemActivity = Robolectric.buildActivity(
            ItemActivity::class.java,
            android.content.Intent(ctx, ItemActivity::class.java).putExtra("id", item.id),
        ).setup().get()
        shoot(itemActivity, "p12-7-item", height = 1800)
    }
}
