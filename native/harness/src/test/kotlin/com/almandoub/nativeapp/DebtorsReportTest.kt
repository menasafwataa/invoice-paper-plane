package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **تقرير «العملاء اللي عليهم فلوس» (#120)**: مجموع الصفوف اللي بتتعرض = الإجمالي بالقرش.
 *
 * ده بالظبط العيب اللي ظهر في تقرير الربح (مجموع الصفوف ≠ الإجمالي بفرق قروش)، فالتقرير ده
 * بيتحرس عليه من الأول: الإجمالي بيتجمع من نفس الأرقام المقرّبة اللي في الصفوف.
 */
class DebtorsReportTest {

    private fun open(): BackupStore {
        val path = "/tmp/debtors-report-test.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val store = BackupStore(JdbcSql(conn)) { File(path).length() }
        store.createSchema()
        return store
    }

    /** نص الفلوس اللي على الشاشة → رقم (بيشيل الفواصل ورمز العملة). */
    private fun parseMoney(text: String): Double =
        text.replace("ج.م", "").replace(",", "").replace("\u00a0", " ").trim().toDouble()

    @Test
    fun the_rows_add_up_to_the_total_to_the_piaster() {
        val store = open()
        store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل أ", openingBalance = 1000.55))
        store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل ب", openingBalance = 250.35))
        store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل ج", openingBalance = 0.10))
        // طرف رصيده صفر ما يظهرش
        store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل صفر", openingBalance = 0.0))
        // مورد ما يظهرش (التقرير للعملاء بس)
        store.saveParty(BackupStore.PartyDraft(kind = "supplier", name = "مورد", openingBalance = 900.0))

        val sheet = Reports.debtors(store, "2026-12-01", "2026-12-31")
        val rows = sheet.blocks.first().rows
        assertEquals("٣ عملاء عليهم فلوس بس", 3, rows.size)
        val sum = rows.sumOf { Money.round2(parseMoney(it[1])) }
        val total = parseMoney(sheet.summary.first { it.label.contains("إجمالي") }.value)
        assertEquals("مجموع الصفوف = الإجمالي", Money.round2(total), Money.round2(sum), 0.001)
        assertEquals("١٠٠٠٫٥٥ + ٢٥٠٫٣٥ + ٠٫١٠", 1251.00, Money.round2(total), 0.001)
        // الأكبر الأول
        assertEquals("عميل أ", rows.first()[0])
        assertTrue("المورد مش في قايمة العملاء", rows.none { it[0] == "مورد" })
    }
}
