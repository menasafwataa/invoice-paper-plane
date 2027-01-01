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
 * **كارت الصنف لازم يعرض كل وحداته** — الأساسية والفرعية، بمعاملها وسعرها.
 *
 * كان الكارت بيقول اسم الوحدة الأساسية بس، فالمعامل (كام قطعة في الكرتونة) وسعر الوحدة الكبيرة
 * ما كانوش على الشاشة خالص — مع إن قرار مينا (٧ ديسمبر) إن المعامل يختلف من صنف لصنف.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33], qualifiers = "ar-rEG-w411dp-h891dp-xhdpi")
class ItemUnitsTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun settle() {
        repeat(40) {
            try {
                Thread.sleep(25)
            } catch (e: InterruptedException) {
            }
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun texts(view: View): List<String> {
        val out = ArrayList<String>()
        fun walk(v: View) {
            if (v is TextView) out.add(v.text.toString())
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(view)
        return out
    }

    private fun open(id: String): List<String> {
        AndroidDb.get(ctx).setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل مينا", "01000000000")
        val activity = Robolectric.buildActivity(
            ItemActivity::class.java,
            Intent(ctx, ItemActivity::class.java).putExtra("id", id),
        ).setup().get()
        settle()
        return texts(activity.window.decorView)
    }

    /** حبة ← باكت ٢٠ ← كرتونة ١٢ باكت (٢٤٠ حبة)، بأسعار مختلفة لكل مستوى. */
    @Test
    fun every_unit_shows_its_factor_and_its_price() {
        val s = store()
        val id = s.saveItem(
            BackupStore.ItemDraft(
                name = "شاي العروسة",
                unit = "حبة",
                unit2Name = "باكت", unit2Factor = 20.0, unit2Price = 22.0,
                unit3Name = "كرتونة", unit3Factor = 12.0, unit3Price = 260.0,
                salePrice = 1.0, costPrice = 0.5, qty = 500.0,
            )
        )
        val lines = open(id)

        assertTrue("الوحدة الأساسية مش موجودة: $lines", lines.any { it.startsWith("حبة") && it.contains("الأساسية") })
        assertTrue(
            "الباكت بمعامله وسعره: $lines",
            lines.any { it.startsWith("باكت") && it.contains("20") && it.contains("22.00") },
        )
        assertTrue(
            "الكرتونة بمعاملها المتراكم (٢٤٠) وسعرها: $lines",
            lines.any { it.startsWith("كرتونة") && it.contains("240") && it.contains("260.00") },
        )
    }

    /** المستوى اللي مالوش سعر منشور بيبان إن سعره محسوب من الوحدة الصغرى — مش رقم مخترع. */
    @Test
    fun a_level_without_a_price_shows_the_computed_one_and_says_so() {
        val s = store()
        val id = s.saveItem(
            BackupStore.ItemDraft(
                name = "سكر",
                unit = "حبة",
                unit2Name = "كرتونة", unit2Factor = 12.0,
                salePrice = 2.0, costPrice = 1.0, qty = 48.0,
            )
        )
        val lines = open(id)
        assertTrue("السعر المحسوب مش باين: $lines", lines.any { it.startsWith("كرتونة") && it.contains("24.00") })
        assertTrue("لازم يقول إنه محسوب", lines.any { it.startsWith("كرتونة") && it.contains("من سعر") })
    }

    /** **الصنف بوحدة واحدة زي ما هو بالحرف** — نفس السطر القديم، مفيش قسم وحدات جديد. */
    @Test
    fun an_item_with_one_unit_keeps_its_old_line() {
        val s = store()
        val id = s.saveItem(
            BackupStore.ItemDraft(name = "زيت", unit = "زجاجة", salePrice = 30.0, costPrice = 25.0, qty = 10.0)
        )
        val lines = open(id)
        assertTrue("السطر القديم: $lines", lines.contains("الوحدة: زجاجة"))
        assertTrue("مفيش قسم وحدات لصنف بوحدة واحدة", lines.none { it == "الوحدات" })
    }
}
