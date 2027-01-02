package com.almandoub.nativeapp

import android.content.Context
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.LocalDate

/**
 * **النسخة التلقائية على الشاشة** (ob-96): كانت بتتعمل كل يوم ومحدش شايفها ولا عارف يرجّعها.
 * التست بيحاكي اليوم اللي بعد النسخة بالحرف: آخر نسخة مسجّلة، والشاشة لازم تقول تاريخها.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class AutoBackupScreenTest {

    // **SQLCipher مش بيتحمّل على الـJVM** (عيب ١٠١) — من غير السطر ده التست بتموت لوحدها.
    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun prefs() = ctx.getSharedPreferences("almandoub-native-prefs", Context.MODE_PRIVATE)

    private fun texts(root: View): List<String> {
        val out = ArrayList<String>()
        fun walk(v: View) {
            if (v is TextView) v.text?.toString()?.let { out.add(it) }
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(root)
        return out
    }

    private fun settle(times: Int = 25) {
        repeat(times) {
            try { Thread.sleep(40) } catch (e: InterruptedException) {}
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun openScreen(): List<String> {
        TestState.resetRole(ctx)
        AndroidDb.reset(ctx)
        val c = Robolectric.buildActivity(BackupActivity::class.java).setup()
        settle()
        return texts(c.get().window.decorView)
    }

    @Test
    fun the_screen_says_the_date_of_the_last_automatic_backup() {
        val day = LocalDate.now(BackupStore.CAIRO).minusDays(1).toString()
        prefs().edit().putString("auto_backup_last_day", day).putString("auto_backup_last_error", null).apply()
        val t = openScreen()
        assertTrue("الشاشة لازم تقول آخر نسخة: $t", t.any { it.contains(day) })
        assertTrue("وفيها كلمة إنها تروح مع التطبيق", t.any { it.contains("بتروح مع التطبيق") || it.contains("مش هتلاقيها") })
    }

    @Test
    fun a_week_old_backup_shows_the_reminder() {
        val old = LocalDate.now(BackupStore.CAIRO).minusDays(10).toString()
        prefs().edit().putString("auto_backup_last_day", old).apply()
        val t = openScreen()
        assertTrue("لازم يظهر تنبيه «خد نسخة بره التليفون»: $t", t.any { it.contains("درايف أو واتساب") })
    }

    @Test
    fun yesterday_backup_has_no_weekly_reminder() {
        val y = LocalDate.now(BackupStore.CAIRO).minusDays(1).toString()
        prefs().edit().putString("auto_backup_last_day", y).apply()
        val t = openScreen()
        assertFalse("مفيش تنبيه قبل ٧ أيام: $t", t.any { it.contains("درايف أو واتساب") })
    }

    @Test
    fun a_failed_attempt_is_shown_not_swallowed() {
        prefs().edit().putString("auto_backup_last_error", "النسخة التلقائية ما اتعملتش: المساحة امتلت").apply()
        val t = openScreen()
        assertTrue("الفشل لازم يبان: $t", t.any { it.contains("آخر محاولة فشلت") && it.contains("المساحة امتلت") })
        prefs().edit().remove("auto_backup_last_error").apply()
    }
}
