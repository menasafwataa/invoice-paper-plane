package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **رجوع ساعة التليفون ما بيمدّدش ترخيص** (١ يناير ٢٠٢٧).
 *
 * الترخيص الموقّع عنده `lastSeenDay` جوه البلوب المشفّر. الترخيص **القديم** (نص عادي قبل
 * التشفير) مالوش، فكان رجوع الساعة بيمدّده. الحل: البرنامج بيحفظ اليوم اللي شاف فيه الجهاز
 * بشكل مشفّر ومستقل، والحساب بيمشي على الأحدث من ساعة الجهاز واليوم المحفوظ.
 */
class LicenseClockTest {

    private val device = "AAAAA-BBBBB"

    @Test
    fun the_billable_day_is_the_later_of_the_phone_clock_and_the_day_we_saw() {
        assertEquals("الساعة رجعت لورا ⇒ بنحاسب بأبعد يوم شفناه", "2027-06-01", Entitlements.billableDay("2026-01-01", "2027-06-01"))
        assertEquals("مفيش يوم محفوظ ⇒ ساعة الجهاز", "2026-01-01", Entitlements.billableDay("2026-01-01", ""))
        assertEquals("قيمة بايظة ⇒ ساعة الجهاز", "2026-01-01", Entitlements.billableDay("2026-01-01", "مش تاريخ"))
        assertEquals("نفس اليوم", "2027-06-01", Entitlements.billableDay("2027-06-01", "2027-06-01"))
    }

    @Test
    fun an_expired_legacy_license_stays_expired_when_the_clock_goes_back() {
        val legacy = StoredLicense("V2.201.2027-01-31.SIG", "2027-01-31", "201", device, lastSeenDay = "", legacy = true)
        val day = Entitlements.billableDay("2026-06-01", "2027-06-01")
        var verifiedOn: String? = null
        val state = Entitlements.evaluate(legacy, day, device) { code, d, t ->
            verifiedOn = t
            if (t > "2027-01-31") License.Result.Bad("انتهت صلاحيته") else License.Result.Ok(
                License.License(code, "2027-01-31", "201", d),
            )
        }
        assertTrue("رجوع الساعة ما بيرجّعش ترخيص خلص", !state.paid)
        assertEquals("والحساب بيحصل على أبعد يوم", "2027-06-01", verifiedOn)
    }

    @Test
    fun the_same_legacy_license_is_paid_before_its_expiry() {
        val legacy = StoredLicense("V2.201.2027-01-31.SIG", "2027-01-31", "201", device, lastSeenDay = "", legacy = true)
        val day = Entitlements.billableDay("2026-12-01", "2026-12-01")
        val state = Entitlements.evaluate(legacy, day, device) { code, d, _ ->
            License.Result.Ok(License.License(code, "2027-01-31", "201", d))
        }
        assertTrue("قبل الانتهاء الترخيص شغال", state.paid)
    }
}
