package com.almandoub.nativeapp

import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **التصريح المدفوع**: النوع اللي الدوال المدفوعة بتقبله. ما بيتعملش إلا من البوابة، وبيمنع
 * إن حد يفتح ميزة مدفوعة بنسيان بوابة في شاشة.
 */
class PaidEntitlementTest {

    private fun store(): BackupStore {
        val path = "/tmp/paid-entitlement-test.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(conn)) { File(path).length() }
        s.createSchema()
        return s
    }

    @Test
    fun there_is_no_grant_without_a_paid_entitlement() {
        assertNull("مفيش ترخيص", PaidEntitlement.grant(PaidFeature.PROFIT, null))
        assertNull(
            "ترخيص مش مدفوع",
            PaidEntitlement.grant(PaidFeature.PROFIT, Entitlement.Free("انتهت")),
        )
    }

    @Test
    fun a_grant_for_one_feature_does_not_open_another() {
        val excel = PaidEntitlement.grant(PaidFeature.EXCEL, Entitlement.Paid("2027-06-30", "ABCDE-FGHIJ", 10))!!
        assertTrue("بيفتح Excel", excel.covers(PaidFeature.EXCEL))
        assertTrue("ما بيفتحش الأرباح", !excel.covers(PaidFeature.PROFIT))
    }

    /** **البوابة في الـcore**: من غير تصريح، الدالة المدفوعة بترفض بدل ما تطلّع رقم. */
    @Test
    fun the_paid_reports_refuse_to_build_without_a_grant() {
        val s = store()
        var threw = false
        try {
            Reports.profit(s, "2026-12-01", "2026-12-31", grant = PaidEntitlement.grant(
                PaidFeature.EXCEL, Entitlement.Paid("2027-06-30", "ABCDE-FGHIJ", 10),
            )!!)
        } catch (e: IllegalArgumentException) {
            threw = true
        }
        assertTrue("تصريح ميزة تانية ما بيفتحش الأرباح", threw)

        var threwFile = false
        try {
            Excel.file(s, Excel.Kind.SALES, "2026-12-01", "2026-12-31", grant = PaidEntitlement.grant(
                PaidFeature.PROFIT, Entitlement.Paid("2027-06-30", "ABCDE-FGHIJ", 10),
            )!!)
        } catch (e: IllegalArgumentException) {
            threwFile = true
        }
        assertTrue("تصريح الأرباح ما بيعملش ملف Excel", threwFile)
    }

    @Test
    fun aging_is_paid_and_its_grant_does_not_open_the_profit_report() {
        val aging = PaidEntitlement.grant(PaidFeature.AGING, Entitlement.Paid("2027-06-30", "ABCDE-FGHIJ", 10))!!
        assertTrue("بيفتح أعمار الديون", aging.covers(PaidFeature.AGING))
        assertTrue("ما بيفتحش الأرباح", !aging.covers(PaidFeature.PROFIT))
        assertTrue("وما بيفتحش Excel", !aging.covers(PaidFeature.EXCEL))
    }

    @Test
    fun every_paid_feature_has_a_permission_and_a_label() {
        val keys = PERMISSION_KEYS.map { it.key }.toSet()
        for (f in PaidFeature.values()) {
            // الميزة اللي مالهاش شرط دور (زي الباركود: مدفوعة بس) صلاحيتها فاضية بالتصميم.
            if (f.needsRole) {
                assertTrue("صلاحية ${f.permission}", f.permission in keys)
            } else {
                assertTrue("مفيش صلاحية لدور: ${f.permission}", f.permission.isEmpty())
            }
            assertTrue("اسم مقروء", f.label.isNotBlank())
        }
    }
}
