package com.almandoub.nativeapp

import android.content.Context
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
import java.net.URLDecoder

/**
 * **«كلّم المطور»** (١ يناير ٢٠٢٧): زرار في الإعدادات بيفتح واتساب على رقم الدعم برسالة فيها
 * اسم البرنامج وإصداره — من غير ما يكتب حاجة.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class DeveloperContactTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun settle(times: Int = 30) {
        repeat(times) {
            try {
                Thread.sleep(40)
            } catch (e: InterruptedException) {
            }
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun texts(activity: android.app.Activity): List<String> {
        val out = ArrayList<String>()
        fun walk(v: View?) {
            if (v == null) return
            if (v is TextView) out.add(v.text?.toString().orEmpty())
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(activity.window.decorView)
        return out
    }

    /** **الرابط على رقم الدعم والرسالة فيها الاسم والإصدار.** */
    @Test
    fun the_whatsapp_link_carries_the_app_name_and_the_version() {
        val url = DeveloperContact.url("المندوب", "2.0.0")
        assertTrue(url, url.startsWith("https://wa.me/201227525066?text="))
        val text = URLDecoder.decode(url.substringAfter("?text="), "UTF-8")
        assertTrue(text, text.contains("المندوب"))
        assertTrue(text, text.contains("2.0.0"))
    }

    /** **الزرار موجود في الإعدادات.** */
    @Test
    fun the_settings_screen_has_the_developer_button() {
        AndroidDb.reset(ctx)
        AndroidDb.get(ctx).setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل التجربة", "01000000000")
        // **«التواصل مع المطور» بقى جوه «عن البرنامج»** — الإعدادات بقت شبكة بلاطات، والشاشة
        // اللي فيها الزرار هي `AboutActivity`.
        val screen = Robolectric.buildActivity(AboutActivity::class.java).setup().get()
        settle()
        val shown = texts(screen)
        assertTrue("الزرار ظاهر: $shown", shown.any { it.contains("التواصل مع المطور") || it.contains("كلّم المطور") })
    }
}
