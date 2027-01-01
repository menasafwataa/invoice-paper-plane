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

/**
 * **استيراد ملف «احفظ الفواتير» الحقيقي** (١٩ ميجا · ١٣٬١٤٤ مستند · ٦٧٬٩٣٤ بند).
 *
 * المطلوب منه: الأعداد والإجماليات تطابق الملف، وكل طرف رصيده بعد الاستيراد **يساوي** `due_amount`
 * بالجنيه — مش قريب.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class HafezImportTest {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()
    private val file = File("/workspace/hf/hf.db")

    private fun importAll(): Triple<BackupStore, Hafez.Plan, BackupStore.ImportStats> {
        val src = HafezSqlite.open(file.absolutePath)
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val tmp = File.createTempFile("hafez", ".json.gz")
        val t0 = System.currentTimeMillis()
        val plan = Hafez.convert(src, tmp)
        val t1 = System.currentTimeMillis()
        val stats = s.importHafez(HafezSqlite.open(file.absolutePath), tmp)
        val t2 = System.currentTimeMillis()
        println("== الزمن: تحويل الملف ${(t1 - t0) / 1000.0} ثانية · الاستيراد ${(t2 - t1) / 1000.0} ثانية · الإجمالي ${(t2 - t0) / 1000.0} ثانية")
        return Triple(s, plan, stats)
    }

    @Test
    fun counts_and_totals_match_the_file() {
        assertTrue("ملف احفظ الفواتير مش موجود: $file", file.exists())
        val (s, plan, _) = importAll()

        println("== الأعداد: فواتير ${plan.invoices} · سندات ${plan.payments} · أطراف ${plan.parties} · أصناف ${plan.products}")
        println("== نقدي ${plan.cashSales} · آجل ${plan.creditSales} · تحصيل ${plan.receipts} · إضافة ${plan.additions}")
        println("== إجمالي الملف ${plan.fileTotal} · المدفوع ${plan.filePaid}")

        // الأعداد اللي في الملف نفسه
        assertEquals(10700, plan.invoices)
        assertEquals(2444, plan.payments)
        assertEquals(1582, plan.receipts)
        assertEquals(862, plan.additions)
        assertEquals(30474417.90, plan.fileTotal, 0.01)

        // اللي دخل فعلاً — نفس سطر الفحص اللي بيتخزن في القاعدة
        println("== سطر الفحص بعد الاستيراد: " + s.importCheckLine())
        assertEquals(10700, s.countInvoices())
        // ٢٬٤٤٤ سند من الملف + سندات التسوية اللي بتخلّي كل رصيد يساوي `due_amount`
        assertTrue(s.countVouchers() >= 2444)
    }

    @Test
    fun every_party_balance_equals_due_amount() {
        assertTrue("ملف احفظ الفواتير مش موجود: $file", file.exists())
        val (s, plan, _) = importAll()

        var checked = 0
        val bad = ArrayList<String>()
        for ((pid, due) in plan.dues) {
            val bal = s.partiesPage(0, 5000, "customer").firstOrNull { it.id == pid }?.balance
                ?: s.partiesPage(0, 5000, "supplier").firstOrNull { it.id == pid }?.balance
            if (bal == null) {
                bad.add("$pid مش موجود")
                continue
            }
            checked++
            if (Math.abs(bal - due) > 0.005) bad.add("$pid: الرصيد $bal والمطلوب $due")
        }
        println("== أطراف عليهم رصيد في الملف: ${plan.dues.size} · اتأكدت: $checked · مخالف: ${bad.size}")
        for (b in bad.take(20)) println("   $b")
        assertEquals(emptyList<String>(), bad)
    }

    @Test
    fun named_merchants_read_back_correctly() {
        assertTrue("ملف احفظ الفواتير مش موجود: $file", file.exists())
        val (s, _, _) = importAll()

        fun balOf(name: String): Double? {
            val rows = s.partiesPage(0, 5, "customer", name) + s.partiesPage(0, 5, "supplier", name)
            return rows.firstOrNull { it.name == name }?.balance
        }
        // ٣ تجار بالاسم من الملف: محمد درويش (المبلغ الكبير اللي الملف بيقول ٠) · هانز جبرة · جرد العربية
        val checks = listOf("محمد درويش" to 0.0, "هانز جبرة" to 6284.89, "جرد العربية" to null)
        for ((name, expected) in checks) {
            val got = balOf(name)
            println("== $name: رصيد $got" + (if (expected != null) " · الملف $expected" else ""))
            assertTrue("$name مش موجود بعد الاستيراد", got != null)
            if (expected != null) assertEquals(name, expected, got!!, 0.01)
        }
    }

    @Test
    fun opening_balances_are_listed() {
        assertTrue("ملف احفظ الفواتير مش موجود: $file", file.exists())
        val src = HafezSqlite.open(file.absolutePath)
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val tmp = File.createTempFile("hafez", ".json.gz")
        val plan = Hafez.convert(src, tmp)
        java.io.FileInputStream(tmp).use { s.importBackup(it) }
        val adj = s.reconcileHafez(plan)
        println("== أرصدة افتتاحية اتكتبت: ${adj.size}")
        var sum = 0.0
        for (a in adj) {
            println("   ${a.name} · ${String.format(java.util.Locale.US, "%,.2f", a.amount)} · ${if (a.direction == "out") "علينا" else "لنا"}")
            sum += if (a.direction == "out") -a.amount else a.amount
        }
        println("   صافي الأثر: ${String.format(java.util.Locale.US, "%,.2f", sum)}")
        assertTrue("مفيش أرصدة افتتاحية خالص", adj.isNotEmpty())
        // **الافتتاحي داخل المجموع**: مجموع سطور الكشف = الرصيد الختامي لكل طرف اتظبط.
        var checked = 0
        val bad = ArrayList<String>()
        for (a in adj) {
            val st = s.partyStatement(a.partyId) ?: continue
            checked++
            val sum = Money.round2(st.opening + st.rows.sumOf { it.effect })
            if (Math.abs(sum - st.closing) >= 0.005) bad.add("${a.name}: السطور $sum · الختامي ${st.closing}")
        }
        println("== كشوف اتأكدت بعد الافتتاحي: $checked · مخالف: ${bad.size}")
        assertEquals(emptyList<String>(), bad)
    }

    @Test
    fun importing_twice_does_not_double_anything() {
        assertTrue("ملف احفظ الفواتير مش موجود: $file", file.exists())
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val tmp = File.createTempFile("hafez", ".json.gz")
        Hafez.convert(HafezSqlite.open(file.absolutePath), tmp)
        java.io.FileInputStream(tmp).use { s.importBackup(it) }
        val first = s.countInvoices()
        val firstPay = s.countVouchers()
        java.io.FileInputStream(tmp).use { s.importBackup(it) }
        println("== استيراد مرتين: فواتير $first ← ${s.countInvoices()} · سندات $firstPay ← ${s.countVouchers()}")
        assertEquals(first, s.countInvoices())
        assertEquals(firstPay, s.countVouchers())
    }
}
