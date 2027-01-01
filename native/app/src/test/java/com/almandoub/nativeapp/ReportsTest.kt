package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream

/**
 * **التقارير**: تقرير الأصناف وتقرير العملاء لازم يطابقوا أرقام الملخص اللي المراجع أكّدها،
 * والرصيد في تقرير العملاء هو **رصيد الطرف النهاردة** مش رصيد آخر مستند في الفترة.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ReportsTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use { s.importBackup(it) }
        return s
    }

    @Test
    fun item_report_is_line_level_and_the_gap_is_the_documented_one() {
        val s = store()
        val totals = s.totals("2000-01-01", "2100-01-01")
        val rows = s.itemReport("2000-01-01", "2100-01-01", 100000)
        val itemSales = Math.round(rows.sumOf { it.sales } * 100.0) / 100.0
        // **تقرير الأصناف على مستوى البنود**: 10,689,118.55 في ملف مينا
        assertEquals(10689118.55, itemSales, 0.5)
        // والفرق عن صافي الفواتير (13,428,621.86) = خصومات وإضافات على مستوى الفاتورة
        assertEquals(2739503.31, Math.round((totals.net - itemSales) * 100.0) / 100.0, 0.5)
        assertTrue(rows.isNotEmpty())
        assertTrue("الربح = البيع − التكلفة", Math.abs(rows.first().profit - (rows.first().sales - rows.first().cost)) < 0.01)
    }

    @Test
    fun party_report_uses_the_live_balance() {
        val s = store()
        val rows = s.partyReport("2000-01-01", "2100-01-01", "customer", 1000)
        assertEquals(205, rows.size)
        // الرصيد الحيّ = رصيد الطرف في القاعدة
        val sample = rows.first()
        val live = s.partiesPage(0, 100000, "customer", sample.name).first { it.id == sample.partyId }
        assertEquals(live.balance, sample.liveBalance, 0.005)
        // ومجموع أرصدة العملاء = إجمالي القايمة (94,391.03 من مراجعة مينا)
        val sum = Math.round(rows.sumOf { it.liveBalance } * 100.0) / 100.0
        assertEquals(94391.03, sum, 0.5)
    }

    /** **يوم مجرّد بيتعرض بصيغة مينا** — كان بيرجع فاضي فكل تواريخ التقارير بتطلع مقطوعة. */
    @Test
    fun bare_iso_day_shows_as_mr_date() {
        assertEquals("\u206626-12-2026\u2069", dateText("2026-12-26"))
        assertEquals("\u206601-12-2026\u2069", dateText("2026-12-01"))
        assertEquals("2026-12-26", cairoDay("2026-12-26"))
        // والتاريخ الكامل (ISO مع وقت) لسه بيتحوّل ليوم القاهرة: ٢٢:٣٠ UTC = ٠٠:٣٠ يوم ٢٧
        assertEquals("2026-12-27", cairoDay("2026-12-26T22:30:00Z"))
    }

    /**
     * **ربح الأصناف = ربح الفواتير** — اختبار دائم على ملف مينا الحقيقي، بمسارين حساب مختلفين:
     * `itemProfitReport` (سطر سطر مع نصيب الخصم) و`invoiceProfitTotal` (مستند مستند).
     */
    @Test
    fun item_profit_total_equals_invoice_level_profit() {
        val s = store()
        val rep = s.itemProfitReport("2000-01-01", "2100-01-01", 100000)
        val docTotal = s.invoiceProfitTotal("2000-01-01", "2100-01-01")
        println("ITEM_PROFIT=" + rep.profitTotal + " DOC_PROFIT=" + docTotal +
            " UNCOSTED_LINES=" + rep.uncostedLines + " UNCOSTED_SALES=" + rep.uncostedSales +
            " ROWS=" + rep.rows.size)
        assertEquals("ربح الأصناف لازم يساوي ربح الفواتير", docTotal, rep.profitTotal, 0.02)
        assertTrue(rep.rows.isNotEmpty())
        assertTrue("فيه بنود من غير تكلفة في ملفه ولازم تتعدّ", rep.uncostedLines > 0)
    }
}
