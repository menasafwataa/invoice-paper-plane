package com.almandoub.nativeapp

import android.content.Context
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream

/**
 * **زمن إضافة صنف وزمن الحفظ** على ملف مينا الحقيقي.
 *
 * إضافة صنف = اللي بيحصل لما المندوب يدوس «أضف»: قراءة سعر البداية (قايمة العميل ← سعر الكرتونة ←
 * سعر القطعة) + حساب السطر + المجموع. الحفظ = كتابة الفاتورة كاملة مع إعادة حساب طرفها ومخزونها.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class EntrySpeedTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use { s.importBackup(it) }
        return s
    }

    @Test
    fun add_item_and_save_timings() {
        val s = store()
        val items = s.itemsPage(0, 5, null)
        val party = s.partiesPage(0, 1, "customer").firstOrNull()
        check(items.isNotEmpty())

        // ١) إضافة صنف: سعر + سطر + مجموع — ٢٠٠ مرة عشان الرقم يستقر.
        val n = 200
        val t0 = System.nanoTime()
        var acc = 0.0
        repeat(n) {
            val p = s.lineStartPrice(party?.id, items[0].id, 1.0) ?: 0.0
            acc += Money.round2(p * 3)
        }
        val perAdd = (System.nanoTime() - t0) / 1_000_000.0 / n
        println("== إضافة صنف: ${"%.2f".format(perAdd)} مللي ثانية · (تحقق ${"%.2f".format(acc)})")

        // ٢) حفظ فاتورة بسطر واحد — ١٠ مرات.
        val m = 10
        val t1 = System.nanoTime()
        repeat(m) { k ->
            s.saveInvoice(
                BackupStore.InvoiceDraft(
                    type = "cash_sale",
                    partyId = party?.id,
                    partyName = party?.name ?: "نقدي",
                    createdAt = "2026-12-31T10:0" + (k % 10) + ":00Z",
                    lines = listOf(
                        BackupStore.DraftLine(
                            productId = items[0].id,
                            productName = items[0].name,
                            unit = items[0].unit,
                            qty = 3.0,
                            price = s.lineStartPrice(party?.id, items[0].id, 1.0) ?: 10.0,
                        ),
                    ),
                    paid = 30.0,
                ),
            )
        }
        val perSave = (System.nanoTime() - t1) / 1_000_000.0 / m
        println("== حفظ فاتورة بسطر واحد: ${"%.2f".format(perSave)} مللي ثانية")
        println("== فواتير القاعدة بعد القياس: ${s.countInvoices()}")
    }
}
