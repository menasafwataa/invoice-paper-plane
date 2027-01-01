package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.ListView
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * **الوحدة بتطلع رقم واحد لشكل واحد** (١ يناير ٢٠٢٧): صنف معامله ١٢ ورصيده ٥٤ — القايمة
 * والكارت وسطر «المتاح» كلهم «4 كرتونة و6 حبة»، مش «54 كرتونة» (رقم بالوحدة الصغرى ولافتة
 * بوحدة السطر) ومش رقم مجرد في الكارت.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class UnitQuantityTest {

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

    private fun layoutList(activity: Activity) {
        views(activity).filterIsInstance<ListView>().forEach { list ->
            list.measure(
                View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1800, View.MeasureSpec.EXACTLY),
            )
            list.layout(0, 0, 1080, 1800)
        }
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun views(activity: Activity): List<View> {
        val out = ArrayList<View>()
        fun walk(v: View?) {
            if (v == null) return
            out.add(v)
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(activity.window.decorView)
        return out
    }

    private fun texts(activity: Activity): List<String> =
        views(activity).filterIsInstance<TextView>().map { it.text?.toString().orEmpty() }

    /** **٥٤ حبة = ٤ كرتونة و٦** في كل شاشة، ومفيش «٥٤ كرتونة» في أي مكان. */
    @Test
    fun unitQuantityIsOneNumberAcrossScreens() {
        val s = store()
        val id = s.saveItem(
            BackupStore.ItemDraft(
                name = "صنف الوحدة",
                unit = "حبة",
                unit2Name = "كرتونة",
                unit2Factor = 12.0,
                salePrice = 10.0,
                qty = 54.0,
            ),
        )
        val levels = s.units(id)
        val expected = "4 كرتونة و6 حبة"

        // الدالة اللي كل الشاشات بتستخدمها — منها سطر «المتاح» في الفاتورة
        assertEquals(expected, Paper.qtyWithUnits(54.0, levels, "حبة"))

        // ١ — القايمة
        val inventory = Robolectric.buildActivity(InventoryActivity::class.java).setup().get()
        settle()
        layoutList(inventory)
        val invTexts = texts(inventory)
        assertTrue("القايمة: $invTexts", invTexts.any { it.contains(expected) })

        // ٢ — كارت الصنف
        val intent = Intent(ctx, ItemActivity::class.java).putExtra("id", id)
        val card = Robolectric.buildActivity(ItemActivity::class.java, intent).setup().get()
        settle()
        val cardTexts = texts(card)
        assertTrue("الكارت: $cardTexts", cardTexts.any { it.contains(expected) })

        // ومفيش رقم بالوحدة الصغرى بلافتة الوحدة الكبيرة
        val all = invTexts + cardTexts
        assertFalse("لافتة غلط: $all", all.any { it.contains("54 كرتونة") })
    }
}
