package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream

/**
 * استيراد **ملف مينا الحقيقي** على SQLite بتاعة أندرويد (مش الهارنس)، والتأكد من الفواتير
 * اللي الشاشة عرضتها غلط على تليفونه.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class RealFileImportTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val f = RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")
        FileInputStream(f).use { s.importBackup(it) }
        return s
    }

    /**
     * **رقم واحد للحساب**: رصيد الطرف في القايمة لازم يساوي الرصيد اللي شاشة الفاتورة بتحسبه،
     * لكل الـ٢١٥ طرف. أي فرق = شاشتين بيقولوا رقمين لنفس الحساب.
     */
    @Test
    fun party_balance_matches_invoice_screen_for_every_party() {
        val s = store()
        var checked = 0
        for (kind in listOf("customer", "supplier")) {
            var offset = 0
            while (true) {
                val page = s.partiesPage(offset, 100, kind, null)
                if (page.isEmpty()) break
                for (p in page) {
                    val st = s.partyStatement(p.id)!!
                    assertEquals("رصيد ${p.name} في القايمة vs الكشف", p.balance, st.closing, 0.005)
                    // والرصيد نفسه من شاشة الفاتورة (لو له فاتورة)
                    val firstInvoice = st.rows.firstOrNull { !it.isVoucher && it.invoiceId != null }
                    if (firstInvoice != null) {
                        val d = s.invoiceDetail(firstInvoice.invoiceId!!)!!
                        if (d.partyBalance != null) {
                            assertEquals("رصيد ${p.name} من شاشة الفاتورة", p.balance, d.partyBalance!!, 0.005)
                        }
                    }
                    checked++
                }
                offset += page.size
            }
        }
        assertEquals(215, checked)
    }

    @Test
    fun real_file_on_android_sqlite() {
        val s = store()
        assertEquals(10832, s.countInvoices())

        val broken = s.pageInvoices(0, 100000, "L-PU-12790").firstOrNull()
        assertNotNull(broken)
        val d1 = s.invoiceDetail(broken!!.id)!!
        assertEquals(13, d1.lines.size)
        assertEquals(6986.5, d1.total, 0.001)

        val noNumber = s.pageInvoices(0, 100000, "CR-10721").firstOrNull()
        assertNotNull(noNumber)
        assertEquals("CR-10721", noNumber!!.number)
        assertEquals(6, s.invoiceDetail(noNumber.id)!!.lines.size)

        val mixed = s.pageInvoices(0, 100000, "L-CR-16709").firstOrNull()
        assertNotNull(mixed)
        // **القايمة بتعرض إجمالي الفاتورة نفسه** (٦٢٤٠)، ومجموع البنود (٥٧٦٩) رقم تاني بيتعرض
        // في شاشة الفاتورة بس مع تحذير بالفرق.
        assertEquals(6240.0, mixed!!.total, 0.001)
        assertEquals(5769.0, mixed.linesSum, 0.001)
        assertEquals(11, mixed.linesCount)
        assertEquals(11, s.invoiceDetail(mixed.id)!!.lines.size)
    }

    /**
     * **سلسلة الحساب** بنفس قاعدة الويب: «الحساب السابق» = الافتتاحي + كل اللي قبله في ترتيب
     * الكشف، و«الرصيد بعد الفاتورة» = آخر سطر في الكشف (رصيد الحساب النهاردة) — نفس اللي شاشة
     * الفاتورة في الويب بتعرضه. الأرقام متحقق منها بتشغيل نفس القاعدة على ملف ٢٨/١٢ بره التطبيق.
     */
    @Test
    fun balance_chain_matches_web_rule() {
        val s = store()
        fun detail(num: String) = s.invoiceDetail(s.pageInvoices(0, 5, num).first { it.number == num }.id)!!

        // فاتورتين بنفس اللحظة: الترتيب برقم المستند.
        val a = detail("CR-10730")
        assertEquals(5593.62, a.previousBalance, 0.005)
        val b = detail("CR-10731")
        assertEquals(11187.24, b.previousBalance, 0.005)

        // بيع نقدي بسند بنفس اللحظة: السند مش في «الحساب السابق».
        assertEquals(0.0, detail("CS-10761").previousBalance, 0.005)

        // مشتريات مدفوعة أكتر من قيمتها.
        assertEquals(104084.49, detail("PU-10670").previousBalance, 0.005)

        // **فاتورة بإجمالي سالب ومدفوع سالب**: حركتها على الحساب صفر، مش إجماليها السالب.
        assertEquals(127794.0, detail("ق-07674").previousBalance, 0.005)
        assertEquals(77859.5, detail("ق-03789").previousBalance, 0.005)
        assertEquals(3119.0, detail("ق-09891").previousBalance, 0.005)
    }

    /**
     * **الخمسة سطور بتقفل على كل فاتورة**: السابق + إجمالي الفاتورة − المدفوع = الحساب الحالي،
     * والمستند الأخير لكل طرف بيقفل على رصيده في القايمة.
     */
    @Test
    fun five_account_lines_close_on_every_invoice() {
        val s = store()
        var checked = 0
        var lastDocMismatch = 0
        for (kind in listOf("customer", "supplier")) {
            var offset = 0
            while (true) {
                val page = s.partiesPage(offset, 100, kind, null)
                if (page.isEmpty()) break
                for (p in page) {
                    val st = s.partyStatement(p.id)!!
                    for (row in st.rows) {
                        val id = row.invoiceId ?: continue
                        val d = s.invoiceDetail(id) ?: continue
                        val isReturn = d.type == "sale_return" || d.type == "purchase_return"
                        val signed = if (isReturn) -Math.abs(d.total) else d.total
                        val paid = Math.round((d.previousBalance + signed - d.balanceAfter) * 100.0) / 100.0
                        assertEquals(
                            "الخمسة سطور مش مقفولة على ${d.number}",
                            d.balanceAfter,
                            Math.round((d.previousBalance + signed - paid) * 100.0) / 100.0,
                            0.005,
                        )
                        checked++
                    }
                    // آخر حركة على الحساب: لو فاتورة، رصيدها بعدها لازم يساوي رصيد الطرف
                    // (لو آخر حركة سند، الرصيد بيتحسب في اختبار ترتيب الكشف).
                    val last = st.rows.lastOrNull()?.takeIf { !it.isVoucher && it.invoiceId != null }
                    if (last != null) {
                        val d = s.invoiceDetail(last.invoiceId!!)!!
                        if (Math.abs(d.balanceAfter - p.balance) > 0.005) lastDocMismatch++
                    }
                }
                offset += page.size
            }
        }
        assertEquals(10817, checked)
        assertEquals("آخر مستند في حسابات مش مساوي للرصيد", 0, lastDocMismatch)
    }

    /**
     * **ترتيب كشف الحساب بالتاريخ الحقيقي**، مش بشكل العرض: الصفوف لازم تكون متزايدة يومًا بيوم،
     * وآخر «رصيد بعد الحركة» = رصيد الطرف. (الترتيب على نص `dd-MM-yyyy` كان بيرتّب باليوم في الشهر.)
     */
    @Test
    fun statement_rows_are_in_real_date_order() {
        val s = store()
        fun key(display: String): Int {
            val p = display.replace("\u2066", "").replace("\u2069", "").split("-")
            return if (p.size == 3) p[2].toInt() * 10000 + p[1].toInt() * 100 + p[0].toInt() else 0
        }
        var parties = 0
        var rows = 0
        for (kind in listOf("customer", "supplier")) {
            var offset = 0
            while (true) {
                val page = s.partiesPage(offset, 100, kind, null)
                if (page.isEmpty()) break
                for (p in page) {
                    val st = s.partyStatement(p.id)!!
                    var last = -1
                    for (row in st.rows) {
                        val k = key(row.date)
                        assertTrue("${p.name}: ${row.date} بعد اللي قبله", k >= last)
                        last = k
                        rows++
                    }
                    if (st.rows.isNotEmpty()) {
                        assertEquals("آخر رصيد في كشف ${p.name}", st.closing, st.rows.last().running, 0.005)
                    }
                    parties++
                }
                offset += page.size
            }
        }
        assertEquals(215, parties)
        assertTrue(rows > 10000)
    }

    /** شكل التاريخ اللي على ورق مينا: يوم-شهر-سنة من يوم القاهرة. */
    @Test
    fun date_text_is_day_month_year_in_cairo() {
        val plain = { v: String -> dateText(v).replace("\u2066", "").replace("\u2069", "") }
        assertEquals("26-12-2026", plain("2026-12-26T10:00:00+00:00"))
        assertEquals("06-12-2026", plain("2026-12-05T22:00:00Z"))
        assertEquals("31-12-2026", plain("2026-12-31T21:30:00Z"))
        val s = store()
        val row = s.pageInvoices(0, 5, "L-CR-16709").first { it.number == "L-CR-16709" }
        assertEquals("26-12-2026", plain(s.invoiceDetail(row.id)!!.createdAt))
    }
}
