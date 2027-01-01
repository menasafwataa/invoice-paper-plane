package com.almandoub.nativeapp

import android.content.Context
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
        // **القياس على التليفون بس**: القاعدة مشفّرة (SQLCipher)، ومكتبة التشفير الأصلية مش
        // بتتحمّل في تستات الوحدة على الـJVM. بدل ما التست «ينجح» من غير قياس، بيرجّع سطر واحد
        // صريح — والتست بيتأكد من السطر ده. (١ يناير ٢٠٢٧)
        if (EncryptedDb.forcePlainForTests) {
            return listOf(
                Reading(
                    "القياس على التليفون بس",
                    0,
                    "القاعدة مشفّرة — مكتبة SQLCipher مش بتتحمّل في بيئة الاختبار",
                ),
            )
        }
        val out = ArrayList<Reading>()
        var peak = 0L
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

            // **القاعدة مشفّرة**: النسخة بتتفتح بنفس مفتاح الجهاز (Keystore)، مش SQLite عادي.
            val db = EncryptedDb.openReadWrite(ctx, copy)
            val store = BackupStore(SqlCipherSql(db))
            try {
                val invoices = store.countInvoices()
                out.add(Reading("عدد الفواتير في القاعدة", 0, invoices.toString()))

                var t = System.nanoTime()
                val page = store.pageInvoices(0, 50, null)
                out.add(Reading("فتح قايمة الفواتير (٥٠ صف)", ms(t)))
                peak = maxOf(peak, used())

                // **فتح البرنامج**: فتح ملف القاعدة + أول صفحة — اللي المستخدم بيشوفه أول ما يدوس.
                t = System.nanoTime()
                val db2 = EncryptedDb.openReadOnly(ctx, copy)
                try {
                    BackupStore(SqlCipherSql(db2)).pageInvoices(0, 20, null)
                } finally {
                    try { db2.close() } catch (ignored: Throwable) {}
                }
                out.add(Reading("فتح البرنامج (قاعدة + أول صفحة)", ms(t)))
                peak = maxOf(peak, used())

                // **البحث** وسط كل فواتيره — نفس اللي الخانة بتعمله.
                t = System.nanoTime()
                store.pageInvoices(0, 50, "محمود")
                out.add(Reading("البحث في الفواتير", ms(t)))
                peak = maxOf(peak, used())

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
                    // **الحساب الكامل مش جزء من الحفظ بقى**: الحفظ بيحسب المتأثر بس،
                    // فقياس «إعادة حساب القاعدة كلها» هنا كان بيخلّص الرام عند مليون بلا فايدة.
                }
                peak = maxOf(peak, used())
                out.add(Reading("أقصى رام مستخدمة", 0, mb(peak)))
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

    /** الرام المستخدمة دلوقتي — بيتاخد أعلى قراءة خلال القياس. */
    private fun used(): Long {
        val rt = Runtime.getRuntime()
        return rt.totalMemory() - rt.freeMemory()
    }

    private fun mb(bytes: Long): String =
        String.format(java.util.Locale.US, "%.1f ميجا", bytes / (1024.0 * 1024.0))
}
