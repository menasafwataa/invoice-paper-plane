package com.almandoub.nativeapp

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.io.FileOutputStream

/**
 * **شاشة «الحسابات» بتصميم مينا** (٢ يناير ٢٠٢٧): أربع كروت وزرارين، بالنصوص بالحرف.
 * التست بيرسم الشاشة ويحفظ PNG للدليل البصري، وبيتأكد إن كل كارت وكل زرار موجود بنصه.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AccountsScreenTest {

    init { EncryptedDb.forcePlainForTests = true }

    private fun texts(root: View, out: MutableList<String> = ArrayList()): MutableList<String> {
        if (root is TextView) out.add(root.text?.toString().orEmpty())
        if (root is ViewGroup) for (i in 0 until root.childCount) texts(root.getChildAt(i), out)
        return out
    }

    @Test
    fun hub_has_four_cards_and_two_buttons() {
        val a: Activity = Robolectric.buildActivity(AccountsActivity::class.java).create().get()
        val all = texts(a.window.decorView)
        for (expected in listOf(
            "الحسابات",
            "العملاء",
            "حسابات العملاء وكشوف الحساب والمستحقات",
            "الموردين",
            "حسابات الموردين وكشوف الحساب والمستحقات",
            "العهدة والسلف",
            "صندوق نقدية كل مندوب وتسوياته",
            "طباعة كشف كل العملاء والموردين (إجمالي)",
            "مشاركة الكشف PDF",
            "التحصيلات وأعمار الديون",
            "من يتأخر في السداد ومنذ متى، مع تذكير واتساب",
        )) {
            assertTrue("ناقص: $expected", all.any { it == expected })
        }

        val decor = a.window.decorView
        val w = 720; val h = 1604
        decor.measure(
            View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY),
        )
        decor.layout(0, 0, w, h)
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(android.graphics.Color.WHITE)
        decor.draw(canvas)
        val out = File("/downloads/shot-accounts.png")
        out.parentFile?.mkdirs()
        FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("SHOT " + out.path + " " + out.length())
        assertTrue("الصورة اتكتبت", out.length() > 0)
    }
}
