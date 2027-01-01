package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.content.Intent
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
import java.io.FileInputStream
import java.io.FileOutputStream

/**
 * **الكمية لازم تبان** في كل مكان بتتعرض فيه الفاتورة: شاشة العرض، شاشة التعديل، والنص/الورق
 * اللي بيتشارك ويتطبع. الملف الحقيقي فيه سطور كمية ٣ و٥ و١٠، فبنشوف بعيننا مش بنفترض.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33], qualifiers = "ar-rEG-w411dp-h891dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class QuantityVisibleTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use { s.importBackup(it) }
        return s
    }

    private fun settle() {
        repeat(30) {
            try { Thread.sleep(50) } catch (e: InterruptedException) {}
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun shoot(activity: Activity, name: String, height: Int = 2400) {
        settle()
        val view: View = activity.window.decorView
        val width = 1080
        view.measure(
            View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, width, height)
        val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(android.graphics.Color.WHITE)
        view.draw(canvas)
        val out = RealData.require("/downloads/qty-$name.png")
        FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("SHOT " + out.path + " " + out.length())
    }

    /** كل النصوص اللي بتتشارك أو تتطبع لازم تحتوي الكمية. */
    @Test
    fun quantity_is_in_share_and_paper() {
        val s = store()
        var withQty = 0
        var bad = 0
        for (row in s.pageInvoices(0, 400, null)) {
            val d = s.invoiceDetail(row.id) ?: continue
            val line = d.lines.firstOrNull { it.qty > 1.0 } ?: continue
            withQty++
            val q = fmt(line.qty)
            val share = Paper.shareText(d, Paper.Ctx("محل مينا"))
            val print = Paper.printHtml(d, Paper.Ctx("محل مينا"))
            val thermal = Paper.thermalHtml(d, Paper.Ctx("محل مينا"))
            val ok = share.contains("$q ×") && print.contains(">$q<") && thermal.contains("$q ×")
            if (!ok) {
                bad++
                if (bad <= 3) println("مش لاقي الكمية $q في ${d.number}: share=${share.contains("$q ×")} print=${print.contains(">$q<")} thermal=${thermal.contains("$q ×")}")
            }
            if (withQty >= 25) break
        }
        println("== فواتير فيها كمية > ١: $withQty · ناقصة الكمية: $bad")
        assertTrue("مفيش فواتير بكمية في الملف", withQty > 0)
        assertTrue("الكمية ناقصة في المشاركة/الورق لـ$bad فاتورة", bad == 0)
    }

    /** وشاشة العرض وشاشة التعديل: صورة بتتشاف. */
    @Test
    fun quantity_shows_on_the_screens() {
        val s = store()
        AndroidDb.get(ctx).setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل مينا", "01000000000")
        val target = s.pageInvoices(0, 400, null).mapNotNull { s.invoiceDetail(it.id) }
            .firstOrNull { d -> d.lines.any { it.qty > 1.0 } } ?: error("مفيش فاتورة بكمية")
        println("== فاتورة الصور: ${target.number} · سطور ${target.lines.map { it.qty }}")

        val view = Robolectric.buildActivity(
            InvoiceActivity::class.java,
            Intent(ctx, InvoiceActivity::class.java).putExtra("id", target.id),
        ).setup().get()
        shoot(view, "invoice")

        val edit = Robolectric.buildActivity(
            NewInvoiceActivity::class.java,
            Intent(ctx, NewInvoiceActivity::class.java).putExtra("id", target.id),
        ).setup().get()
        shoot(edit, "edit")
    }

    /** فاتورة ٣ بنود بكميات ٥ و١ و١ → «إجمالي الكمية: ٧» في الأربع أماكن. */
    @Test
    fun total_quantity_appears_everywhere() {
        val s = store()
        val item = s.itemsPage(0, 1, null).first()
        val party = s.partiesPage(0, 1, "customer").firstOrNull()
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale",
                partyId = party?.id,
                partyName = party?.name ?: "نقدي",
                createdAt = "2026-12-31T09:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(item.id, item.name, item.unit, 5.0, 10.0),
                    BackupStore.DraftLine(item.id, item.name, item.unit, 1.0, 10.0),
                    BackupStore.DraftLine(item.id, item.name, item.unit, 1.0, 10.0),
                ),
                paid = 70.0,
            ),
        )
        val d = s.invoiceDetail(id) ?: error("الفاتورة ما اتحفظتش")
        val share = Paper.shareText(d, Paper.Ctx("محل مينا"))
        val print = Paper.printHtml(d, Paper.Ctx("محل مينا"))
        val thermal = Paper.thermalHtml(d, Paper.Ctx("محل مينا"))
        println("== إجمالي الكمية المتوقع ٧ · share=${share.contains("إجمالي الكمية: 7")} print=${print.contains("إجمالي الكمية: 7")} thermal=${thermal.contains("إجمالي الكمية: 7")}")
        assertTrue("المشاركة: " + share.takeLast(400), share.contains("إجمالي الكمية: 7"))
        assertTrue("الطباعة", print.contains("إجمالي الكمية: 7"))
        assertTrue("الحرارية", thermal.contains("إجمالي الكمية: 7"))
        // والشاشة: نفتح الفاتورة ونشوف السطر
        AndroidDb.get(ctx).setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل مينا", "01000000000")
        val view = Robolectric.buildActivity(
            InvoiceActivity::class.java,
            Intent(ctx, InvoiceActivity::class.java).putExtra("id", id),
        ).setup().get()
        settle()
        val texts = ArrayList<String>()
        fun walk(v: View) {
            if (v is android.widget.TextView) v.text?.toString()?.let { texts.add(it) }
            if (v is android.view.ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(view.window.decorView)
        println("== على الشاشة: " + texts.filter { it.contains("الكمية") || it.contains("مجموع البنود") })
        assertTrue("السطر مش على الشاشة: " + texts.filter { it.contains("الكمية") }, texts.any { it.contains("إجمالي الكمية") && it.contains("7") })
        shoot(view, "total-qty")
    }
}
