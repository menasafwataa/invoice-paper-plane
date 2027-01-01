package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream

/**
 * **مجموع سطور الكشف = الرصيد الختامي، لكل طرف على حدة، على أي نسخة احتياطية.**
 *
 * الفكرة: الكشف بيطبع «الرصيد الحالي» من العمود المخزّن (`parties.balance`)، والسطور فوقه
 * بتتحسب لحظيًا من المستندات والسندات. لو الاتنين اختلفوا، صاحب المحل بيشوف قايمة ما بتجمعش
 * على الرقم اللي تحتها — وده اللي بيكسر الثقة. التست ده بيمنع الفرق من أصله.
 *
 * **نص قرش = فشل** (مش «قريب»): أي فرق ≥ 0.005 بيرسب، وباسم الطرف والرقمين والفرق.
 *
 * المسار: `-DbackupFile=/path/to/backup.gz` أو `BACKUP_FILE=...`، والافتراضي نسخة مينا
 * (٢٨ ديسمبر ٢٠٢٦). لو الملف مش موجود التست بيتخطّى (Assume) بدل ما يفشل على جهاز مافيهوش نسخة.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class StatementClosingTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun backupFile(): File = File(
        System.getProperty("backupFile")
            ?: System.getenv("BACKUP_FILE")
            ?: "/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz"
    )

    private fun store(): BackupStore {
        val f = backupFile()
        Assume.assumeTrue("مفيش نسخة احتياطية على المسار: ${f.path}", f.isFile)
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(f).use { s.importBackup(it) }
        return s
    }

    /** كل الأطراف: عملاء + موردين. */
    private fun parties(s: BackupStore) =
        s.partiesPage(0, 100000, "customer", null) + s.partiesPage(0, 100000, "supplier", null)

    @Test
    fun every_partys_rows_add_up_to_the_closing_balance() {
        val s = store()
        val all = parties(s)
        assertTrue("مفيش أطراف في النسخة الاحتياطية", all.isNotEmpty())

        var passed = 0
        val failed = ArrayList<String>()
        for (p in all) {
            val st = s.partyStatement(p.id)
            if (st == null) {
                failed.add("${p.name} (${p.id}) — الكشف مش موجود")
                continue
            }
            val sum = Money.round2(st.opening + st.rows.sumOf { it.effect })
            val diff = Math.abs(sum - st.closing)
            if (diff >= 0.005) {
                failed.add(
                    "${p.name} (${p.id}) — السطور ${Paper.money(sum)} · الختامي ${Paper.money(st.closing)}" +
                        " · فرق ${Paper.money(diff)}"
                )
            } else {
                passed++
            }
        }
        assertTrue(
            "عدّى $passed · فشل ${failed.size} من ${all.size}\n" + failed.joinToString("\n"),
            failed.isEmpty(),
        )
    }

    /** والسطر الأخير في الكشف (الرصيد الجاري) لازم يقف على نفس الرقم اللي فوق. */
    @Test
    fun the_last_running_row_lands_on_the_closing_balance() {
        val s = store()
        val failed = ArrayList<String>()
        var passed = 0
        for (p in parties(s)) {
            val st = s.partyStatement(p.id) ?: continue
            val last = st.rows.lastOrNull()?.running ?: st.opening
            val diff = Math.abs(Money.round2(last) - st.closing)
            if (diff >= 0.005) {
                failed.add("${p.name} (${p.id}) — آخر سطر ${Paper.money(last)} · الختامي ${Paper.money(st.closing)}")
            } else {
                passed++
            }
        }
        assertTrue(
            "عدّى $passed · فشل ${failed.size}\n" + failed.joinToString("\n"),
            failed.isEmpty(),
        )
    }

    /** والشاشتين اللي بيعرضوا نفس الرقم: قايمة الأطراف والكشف. */
    @Test
    fun the_party_list_balance_equals_the_statement_closing() {
        val s = store()
        val failed = ArrayList<String>()
        var passed = 0
        for (p in parties(s)) {
            val st = s.partyStatement(p.id) ?: continue
            val diff = Math.abs(Money.round2(p.balance) - st.closing)
            if (diff >= 0.005) {
                failed.add("${p.name} (${p.id}) — القايمة ${Paper.money(p.balance)} · الكشف ${Paper.money(st.closing)}")
            } else {
                passed++
            }
        }
        assertTrue(
            "عدّى $passed · فشل ${failed.size}\n" + failed.joinToString("\n"),
            failed.isEmpty(),
        )
    }
}
