package com.almandoub.nativeapp

import android.content.Context
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * **اللي رصيده صفر مخفي** (قرار مينا، ١ يناير ٢٠٢٧) — الفلتر في SQL (`PartyFilter.hideZero`)،
 * فالعدّاد والإجمالي بيتبعوه زي السطور بالظبط.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class PartiesHiddenZeroTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        s.setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل التجربة", "01000000000")
        return s
    }

    private fun settle(times: Int = 30) {
        repeat(times) {
            try {
                Thread.sleep(40)
            } catch (e: InterruptedException) {
            }
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun texts(): List<String> {
        val out = ArrayList<String>()
        fun walk(v: View?) {
            if (v == null) return
            if (v is TextView) out.add(v.text?.toString().orEmpty())
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(activity.window.decorView)
        return out
    }

    private lateinit var activity: android.app.Activity

    private fun threeParties(): BackupStore {
        val s = store()
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عليه فلوس", phone = null, openingBalance = 100.0))
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "ليه فلوس", phone = null, openingBalance = -50.0))
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "مصفّر", phone = null, openingBalance = 0.0))
        return s
    }

    /** **السطور والعدّاد والإجمالي كلهم بدون المصفّرين.** */
    @Test
    fun the_zero_balance_party_is_hidden_from_the_rows_and_the_totals() {
        val s = threeParties()
        val all = BackupStore.PartyFilter(kind = "customer")
        val hidden = BackupStore.PartyFilter(kind = "customer", hideZero = true)

        assertEquals("كل الأطراف", 3, s.countPartiesFiltered(all))
        assertEquals("بدون المصفّرين", 2, s.countPartiesFiltered(hidden))
        assertEquals(2, s.partyTotalsFiltered(hidden).second)
        val names = s.pagePartiesFiltered(0, 50, hidden).map { it.name }
        assertEquals(listOf("عليه فلوس", "ليه فلوس"), names.sorted())
    }

    /** **الافتراضي في الشاشة مخفي** — الزرار بيقول كده من أول فتحة. */
    @Test
    fun the_parties_screen_starts_with_zero_balance_hidden() {
        threeParties()
        activity = Robolectric.buildActivity(PartiesActivity::class.java).setup().get()
        settle()
        val shown = texts()
        assertTrue("الزرار بيقول الحالة: $shown", shown.any { it.contains("بدون رصيد صفر") })
    }
}
