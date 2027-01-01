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
 * صور من الشاشات الحقيقية: بندر الرسم بتاع أندرويد (Robolectric NATIVE) ونطلّع PNG.
 * البيانات هي ملف مينا الحقيقي المستورد.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33], qualifiers = "ar-rEG-w411dp-h891dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ScreenshotTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun importReal() {
        AndroidDb.reset(ctx)
        val store = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use {
            store.importBackup(it)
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
        val out = RealData.require("/downloads/shot-$name.png")
        FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("SHOT " + out.path + " " + out.length())
    }

    @Test
    fun screens() {
        importReal()
        AndroidDb.get(ctx).setSetting("first_open_done", "1")
        // بوابة أول فتح بقت بره القاعدة (SharedPreferences) — لازم تتسجّل قبل تصوير الشاشة الرئيسية.
        StoreInfo.save(ctx, "محل مينا", "01000000000")
        val store = AndroidDb.get(ctx)

        val list = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        shoot(list, "1-invoices")

        val itemEdit = Robolectric.buildActivity(ItemEditActivity::class.java).setup().get()
        shoot(itemEdit, "14-item-new")

        val voucher = Robolectric.buildActivity(VoucherActivity::class.java).setup().get()
        shoot(voucher, "12-voucher")

        val partyEdit = Robolectric.buildActivity(
            PartyEditActivity::class.java,
            android.content.Intent(ctx, PartyEditActivity::class.java).putExtra("kind", "customer"),
        ).setup().get()
        shoot(partyEdit, "13-party-new")

        // شاشة فاتورة جديدة (فاضية) وشاشة تعديل فاتورة موجودة
        val fresh = Robolectric.buildActivity(NewInvoiceActivity::class.java).setup().get()
        shoot(fresh, "10-new-invoice")

        val inv = store.pageInvoices(0, 50, "L-CR-16709").first()
        val edit = Robolectric.buildActivity(
            NewInvoiceActivity::class.java,
            android.content.Intent(ctx, NewInvoiceActivity::class.java).putExtra("id", inv.id),
        ).setup().get()
        shoot(edit, "11-edit-invoice")
        val invoiceActivity = Robolectric.buildActivity(
            InvoiceActivity::class.java,
            android.content.Intent(ctx, InvoiceActivity::class.java).putExtra("id", inv.id),
        ).setup().get()
        shoot(invoiceActivity, "2-invoice")

        val stock = Robolectric.buildActivity(InventoryActivity::class.java).setup().get()
        shoot(stock, "3-stock")

        val reports = Robolectric.buildActivity(ReportsActivity::class.java).setup().get()
        shoot(reports, "5-reports")
        // ونازل لتحت: قسم ربح الأصناف وتقرير الحسابات ويوم بيوم لازم يتشافوا مش بس يتخمّوا.
        fun findScroll(v: android.view.View?): android.widget.ScrollView? {
            if (v is android.widget.ScrollView) return v
            if (v is android.view.ViewGroup) {
                for (i in 0 until v.childCount) findScroll(v.getChildAt(i))?.let { return it }
            }
            return null
        }
        // الشاشة طويلة: صورة واحدة بكامل طولها عشان قسم ربح الأصناف والحسابات ويوم بيوم يتشافوا.
        shoot(reports, "5-reports-full", height = 3600)

        val parties = Robolectric.buildActivity(PartiesActivity::class.java).setup().get()
        shoot(parties, "6-parties")

        val settings = Robolectric.buildActivity(SettingsActivity::class.java).setup().get()
        shoot(settings, "7-settings", height = 2200)

        val team = Robolectric.buildActivity(TeamActivity::class.java).setup().get()
        shoot(team, "12-team", height = 1600)

        val vouchers = Robolectric.buildActivity(VouchersActivity::class.java).setup().get()
        shoot(vouchers, "14-vouchers", height = 1600)

        val diag = Robolectric.buildActivity(DiagnosticsActivity::class.java).setup().get()
        shoot(diag, "13-diagnostics", height = 1800)

        // فاتورة مدفوعة بزيادة: سطر الزيادة لازم يقول «اتخصمت من رصيد سابق» مش «فضلت في حسابه».
        val over = store.pageInvoices(0, 100000, "L-CR-16715").first()
        val overActivity = Robolectric.buildActivity(
            InvoiceActivity::class.java,
            android.content.Intent(ctx, InvoiceActivity::class.java).putExtra("id", over.id),
        ).setup().get()
        shoot(overActivity, "8-overpaid")

        val first = Robolectric.buildActivity(FirstOpenActivity::class.java).setup().get()
        shoot(first, "9-first-open")

        val item = store.itemsPage(0, 50, null).first { it.onHand > 0 }
        val itemActivity = Robolectric.buildActivity(
            ItemActivity::class.java,
            android.content.Intent(ctx, ItemActivity::class.java).putExtra("id", item.id),
        ).setup().get()
        shoot(itemActivity, "4-item")

        // **سجل الحركات**: فاتورة اتعملت واتعدلت جوه البرنامج — السجل لازم يبان جوه المستند نفسه.
        val logParty = store.saveParty(
            BackupStore.PartyDraft(kind = "customer", name = "عميل السجل", phone = null, openingBalance = 0.0),
        )
        fun logDraft(price: Double, paid: Double) = BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = logParty, partyName = "عميل السجل",
            createdAt = java.time.Instant.now().toString(),
            lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 2.0, price = price)),
            paid = paid,
        )
        val loggedId = store.saveInvoice(logDraft(100.0, 0.0))
        store.updateInvoice(loggedId, logDraft(125.0, 50.0))
        val logged = Robolectric.buildActivity(
            InvoiceActivity::class.java,
            android.content.Intent(ctx, InvoiceActivity::class.java).putExtra("id", loggedId),
        ).setup().get()
        shoot(logged, "15-invoice-log", height = 2600)

        // **قوايم الأسعار**: قايمة فيها أسعار أقمشة عشان الشاشة تتشاف ببيانات حقيقية مش فاضية.
        val wholeId = store.savePriceList("جملة", isDefault = true)
        val halfId = store.savePriceList("نص جملة")
        for (it2 in store.itemsPage(0, 6, null)) {
            store.setListPrice(wholeId, it2.id, 34.5)
            store.setListPrice(halfId, it2.id, 39.0)
        }
        val priceLists = Robolectric.buildActivity(PriceListsActivity::class.java).setup().get()
        shoot(priceLists, "16-price-lists", height = 1800)

        val labels = Robolectric.buildActivity(LabelActivity::class.java).setup().get()
        shoot(labels, "17-labels", height = 1800)

        // رسالة مجدولة حقيقية على بياناته: بتظهر في الشاشة بحالتها ووقتها.
        val dueParty = store.partiesPage(0, 1, "customer", null).first()
        store.scheduleMessage(
            dueParty.id, dueParty.phone ?: "01000000001",
            WhatsApp.reminderText(dueParty.name, dueParty.balance, "محل مينا"),
            System.currentTimeMillis() + 86_400_000,
        )
        val messages = Robolectric.buildActivity(MessagesActivity::class.java).setup().get()
        shoot(messages, "18-messages", height = 1600)
    }
}
