package com.almandoub.nativeapp

import android.app.Activity
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * **كل مربع في الإعدادات بيفتح شاشته** (٢ يناير ٢٠٢٧).
 *
 * مينا لقى زرارين بايظين في نفس الشاشة («قالب الفاتورة» و«الفريق والأدوار»)، فالتست ده بيدوس
 * على العشرة كلهم ويتأكد من الشاشة اللي بتفتح — عشان عيب زي ده مايتكررش.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class SettingsTilesTest {

    init { EncryptedDb.forcePlainForTests = true }

    private fun tileWithText(root: View, label: String): View? {
        if (root is TextView && root.text?.toString() == label) {
            var cur: View? = root
            while (cur != null) {
                if (cur.isClickable) return cur
                cur = cur.parent as? View
            }
        }
        if (root is ViewGroup) {
            for (i in 0 until root.childCount) tileWithText(root.getChildAt(i), label)?.let { return it }
        }
        return null
    }

    @Test
    fun every_settings_tile_opens_its_screen() {
        TestState.resetRole(RuntimeEnv.ctx())
        TestState.resetLicense(RuntimeEnv.ctx())
        val a: Activity = Robolectric.buildActivity(SettingsActivity::class.java).create().get()
        val cases = listOf(
            "النسخة الاحتياطية" to BackupActivity::class.java.name,
            "الطباعة" to PrintHubActivity::class.java.name,
            "الفريق والأدوار" to TeamActivity::class.java.name,
            "رسائل واتساب" to MessagesActivity::class.java.name,
            "قوايم الأسعار" to PriceListsActivity::class.java.name,
            "سجل النشاط" to ActivityLogActivity::class.java.name,
            "التشخيص" to DiagnosticsActivity::class.java.name,
            "عن البرنامج" to AboutActivity::class.java.name,
            "الأمان" to SecurityActivity::class.java.name,
            "البرنامج والتفعيل" to ProgramSettingsActivity::class.java.name,
        )
        for ((label, expected) in cases) {
            val tile = tileWithText(a.window.decorView, label)
            assertTrue("المربع «$label» مش موجود", tile != null)
            tile!!.performClick()
            val next = shadowOf(a).nextStartedActivity
            assertEquals("«$label» بيفتح", expected, next?.component?.className)
        }
    }
}

/** تطبيق الاختبار — بنستخدمه عشان الحالة تتصفّر من غير ما نلمس شاشة. */
internal object RuntimeEnv {
    fun ctx(): android.content.Context = org.robolectric.RuntimeEnvironment.getApplication()
}
