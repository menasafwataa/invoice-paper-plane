package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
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

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val f = File("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")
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
     * الكشف، و«الرصيد بعد الفاتورة» = السابق + أثر الفاتورة + السندات اللي بعدها.
     * الأرقام دي متحقق منها بتشغيل نفس القاعدة على ملف ٢٨/١٢ بره التطبيق.
     */
    @Test
    fun balance_chain_matches_web_rule() {
        val s = store()
        fun detail(num: String) = s.invoiceDetail(s.pageInvoices(0, 5, num).first { it.number == num }.id)!!

        // فاتورتين بنفس اللحظة: الترتيب برقم المستند، والرصيد بعده = السابق + الأثر + السندات اللي بعده.
        val a = detail("CR-10730")
        assertEquals(5593.62, a.previousBalance, 0.005)
        assertEquals(-1997.56, a.balanceAfter, 0.005)
        val b = detail("CR-10731")
        assertEquals(11187.24, b.previousBalance, 0.005)
        assertEquals(-1999.31, b.balanceAfter, 0.005)

        // بيع نقدي بسند بنفس اللحظة: السند مش في «الحساب السابق».
        val cash = detail("CS-10761")
        assertEquals(0.0, cash.previousBalance, 0.005)
        assertEquals(0.0, cash.balanceAfter, 0.005)

        // مشتريات مدفوعة أكتر من قيمتها: الرصيد بعدها بينزل بالزيادة.
        val purchase = detail("PU-10670")
        assertEquals(96277.49, purchase.previousBalance, 0.005)
        assertEquals(86501.86, purchase.balanceAfter, 0.005)
    }
}
