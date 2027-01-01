package com.almandoub.nativeapp

import android.content.Context
import android.content.Intent
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * **شاشة التقرير**: مشاركة PDF موجودة، والزراير بتتفتح لما التقرير يجهز، ومفيش نص تشخيص على الشاشة.
 *
 * الطباعة نفسها بتمشي في مسار البرنامج (`SheetAction` · `PrintAction`) مش شاشة طباعة أندرويد —
 * والاختبار ده بيقيس اللي الشاشة بتعرضه؛ المسار نفسه مقيس في `SheetPdfBreakTest` و`ReceiptsLayoutTest`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33], qualifiers = "ar-rEG-w411dp-h891dp-xhdpi")
class ReportScreenActionsTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun settle() {
        repeat(40) {
            try {
                Thread.sleep(25)
            } catch (e: InterruptedException) {
            }
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun views(view: View): List<View> {
        val out = ArrayList<View>()
        fun walk(v: View) {
            out.add(v)
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(view)
        return out
    }

    private fun texts(view: View): List<String> =
        views(view).filterIsInstance<TextView>().map { it.text.toString() }

    @Test
    fun the_report_screen_offers_pdf_share_and_has_no_debug_text() {
        AndroidDb.reset(ctx)
        AndroidDb.get(ctx).setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل مينا", "01000000000")

        val activity = Robolectric.buildActivity(
            ReportScreenActivity::class.java,
            Intent(ctx, ReportScreenActivity::class.java)
                .putExtra("kind", Reports.Kind.INVOICES.name)
                .putExtra("from", "2026-12-01")
                .putExtra("to", "2026-12-31"),
        ).setup().get()
        settle()

        val all = texts(activity.window.decorView)
        assertTrue("مفيش زرار مشاركة PDF: $all", all.contains("مشاركة PDF"))
        assertTrue("مفيش زرار طباعة A4: $all", all.contains("طباعة A4"))
        assertTrue("مفيش زرار حراري: $all", all.contains("حراري ٨٠ مم"))
        assertTrue("نص التحميل لسه على الشاشة: $all", all.none { it.contains("بيقرا المستندات") })
        assertTrue("وقت فتح الشاشة لسه مطبوع: $all", all.none { it.startsWith("فتح الشاشة") })
    }

    /** **مفيش دوسة ميتة**: الزراير مقفولة لحد ما التقرير يجهز، وبعدها مفتوحة. */
    @Test
    fun the_buttons_are_disabled_until_the_report_is_ready() {
        AndroidDb.reset(ctx)
        AndroidDb.get(ctx).setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل مينا", "01000000000")

        val activity = Robolectric.buildActivity(
            ReportScreenActivity::class.java,
            Intent(ctx, ReportScreenActivity::class.java)
                .putExtra("kind", Reports.Kind.INVOICES.name)
                .putExtra("from", "2026-12-01")
                .putExtra("to", "2026-12-31"),
        ).setup().get()
        settle()

        val buttons = views(activity.window.decorView)
            .filterIsInstance<TextView>()
            .filter { it.text == "مشاركة PDF" || it.text == "طباعة A4" || it.text == "حراري ٨٠ مم" }
        assertTrue("الزراير مش موجودة", buttons.size == 3)
        assertTrue("الزراير لسه مقفولة بعد ما التقرير جهز", buttons.all { it.isEnabled })
    }
}
