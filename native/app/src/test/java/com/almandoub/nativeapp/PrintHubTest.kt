package com.almandoub.nativeapp

import android.app.Activity
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * **كل مربع في شاشة الطباعة بيفتح شاشته** (٢ يناير ٢٠٢٧): العيب اللي مينا لقاه إن «قالب الفاتورة»
 * فتح الإعدادات. التست بيدوس على كل مربع ويتأكد من الشاشة اللي اتفتحت.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class PrintHubTest {

    init { EncryptedDb.forcePlainForTests = true }

    private fun findClickableWithText(root: View, label: String): View? {
        if (root is TextView && root.text?.toString() == label) {
            var cur: View? = root
            while (cur != null) {
                if (cur.isClickable) return cur
                cur = cur.parent as? View
            }
        }
        if (root is ViewGroup) {
            for (i in 0 until root.childCount) findClickableWithText(root.getChildAt(i), label)?.let { return it }
        }
        return null
    }

    @Test
    fun every_tile_opens_its_own_screen() {
        val a: Activity = Robolectric.buildActivity(PrintHubActivity::class.java).create().get()
        val cases = listOf(
            "قالب الفاتورة" to TemplateActivity::class.java.name,
            "طباعة ليبل" to LabelActivity::class.java.name,
            "طابعة الإيصالات" to com.almandoub.nativeapp.printing.PrintingSettingsActivity::class.java.name,
        )
        for ((label, expected) in cases) {
            val tile = findClickableWithText(a.window.decorView, label)
            assertEquals("المربع «$label» مش موجود", true, tile != null)
            tile!!.performClick()
            val next = shadowOf(a).nextStartedActivity
            assertEquals("«$label» بيفتح", expected, next?.component?.className)
        }
    }
}
