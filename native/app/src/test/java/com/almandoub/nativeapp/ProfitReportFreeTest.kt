package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.FileInputStream

/**
 * **«تقرير المبيعات والأرباح» بيفتح على حساب غير مفعّل** (عيب ٩، ٢ يناير ٢٠٢٧).
 *
 * العيب: الشاشة شالت البوابة من `PROFIT`، بس `load()` كان لسه بيرمي استثناء لو مفيش تصريح —
 * فالتقرير كان **مرفوض للجميع**، مدفوع ومجاني. التست ده بيثبت إنه بيفتح وبيطلع أرقام من غير أي
 * تصريح، وإن التصريح لو اتبعت لازم يكون للأرباح.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ProfitReportFreeTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use {
            s.importBackup(it)
        }
        return s
    }

    @Test
    fun a_the_profit_report_opens_with_no_grant_at_all() {
        val s = store()
        val sheet = Reports.profit(s, "2026-12-01", "2026-12-28")
        assertNotNull(sheet)
        assertTrue("التقرير لازم يطلع ملخص", sheet.summary.isNotEmpty())
    }

    @Test
    fun b_a_grant_for_another_feature_is_still_refused() {
        val s = store()
        val wrong = PaidEntitlement.grant(PaidFeature.EXCEL, fakePaid())
        var threw = false
        try {
            Reports.profit(s, "2026-12-01", "2026-12-28", grant = wrong)
        } catch (e: Throwable) {
            threw = true
        }
        assertTrue("تصريح Excel ما يفتحش الأرباح", threw)
    }

    private fun fakePaid(): Entitlement = Entitlement.Paid("2099-12-31", "test", 9999)
}
