package com.almandoub.nativeapp

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import java.io.File

/**
 * **قياس السرعة على بياناته هو**: نفس الشغل اللي الشاشات بتعمله (قايمة · مستند · أطراف · تقرير ·
 * حفظ)، بيتقاس على **نسخة** من قاعدته مش على قاعدته — عشان القياس ما يسيبش فاتورة ولا يحرّك رقم.
 *
 * الرقم هنا بيتقاس على الجهاز اللي التطبيق شغال عليه. أي رقم من مكان تاني مش رقمه.
 */
object SpeedHarness {

    data class Reading(val label: String, val ms: Long, val note: String = "")

    fun measure(ctx: Context): List<Reading> {
        val out = ArrayList<Reading>()
        val live = ctx.getDatabasePath("almandoub-native.db")
        if (!live.exists()) {
            out.add(Reading("مفيش قاعدة على الجهاز", 0, "استورد نسخة الأول"))
            return out
        }
        val copy = File(ctx.cacheDir, "speed-copy.db")
        try {
            if (copy.exists()) copy.delete()
            val t0 = System.nanoTime()
            live.copyTo(copy, overwrite = true)
            out.add(Reading("نسخ ملف القاعدة", ms(t0), mb(copy.length())))
            // ملف الـWAL جنب القاعدة لو موجود، وإلا النسخة تبان ناقصة
            val wal = File(live.path + "-wal")
            if (wal.exists()) wal.copyTo(File(copy.path + "-wal"), overwrite = true)

            val db = SQLiteDatabase.openDatabase(copy.path, null, SQLiteDatabase.OPEN_READWRITE)
            val store = BackupStore(AndroidSql(db))
            try {
                val invoices = store.countInvoices()
                out.add(Reading("عدد الفواتير في القاعدة", 0, invoices.toString()))

                var t = System.nanoTime()
                val page = store.pageInvoices(0, 50, null)
                out.add(Reading("فتح قايمة الفواتير (٥٠ صف)", ms(t)))

                val firstId = page.firstOrNull()?.id
                if (firstId != null) {
                    t = System.nanoTime()
                    store.invoiceDetail(firstId)
                    out.add(Reading("فتح مستند فاتورة", ms(t)))
                }

                t = System.nanoTime()
                store.partiesPage(0, 50, "customer", null)
                out.add(Reading("فتح قايمة الأطراف (٥٠ صف)", ms(t)))

                t = System.nanoTime()
                val today = cairoDay(java.time.Instant.now().toString())
                store.itemProfitReport(today, today, 200)
                out.add(Reading("تقرير ربح الأصناف (يوم)", ms(t)))

                // الحفظ على النسخة: فاتورة حقيقية بكود صنف حقيقي، والقاعدة دي بتتمسح بعدها.
                val party = store.partiesPage(0, 1, "customer", null).firstOrNull()
                val item = store.itemsPage(0, 1, null).firstOrNull()
                if (party != null && item != null) {
                    fun draft() = BackupStore.InvoiceDraft(
                        type = "credit_sale",
                        partyId = party.id,
                        partyName = party.name,
                        createdAt = java.time.Instant.now().toString(),
                        lines = listOf(
                            BackupStore.DraftLine(item.id, item.name, item.unit, qty = 1.0, price = 10.0),
                        ),
                    )
                    t = System.nanoTime()
                    store.saveInvoice(draft())
                    out.add(Reading("حفظ فاتورة", ms(t)))
                    // **الحفظ التاني**: لو نفس التكلفة، يبقى الحفظ بيعيد حساب القاعدة كلها كل مرة
                    // مش بيحسب اللي اتغيّر بس — وده اللي يبان على تليفونه مع ١٠ آلاف فاتورة.
                    t = System.nanoTime()
                    store.saveInvoice(draft())
                    out.add(Reading("حفظ فاتورة (تاني)", ms(t)))
                    out.add(Reading("منها: إعادة حساب القاعدة كلها", store.derivedPassMs()))
                }
            } finally {
                try {
                    db.close()
                } catch (ignored: Throwable) {
                }
            }
        } catch (e: Throwable) {
            out.add(Reading("القياس وقف", 0, e.javaClass.simpleName + ": " + (e.message ?: "")))
        } finally {
            try {
                copy.delete()
                File(copy.path + "-wal").delete()
            } catch (ignored: Throwable) {
            }
        }
        return out
    }

    private fun ms(t0: Long): Long = (System.nanoTime() - t0) / 1_000_000

    private fun mb(bytes: Long): String =
        String.format(java.util.Locale.US, "%.1f ميجا", bytes / (1024.0 * 1024.0))
}
