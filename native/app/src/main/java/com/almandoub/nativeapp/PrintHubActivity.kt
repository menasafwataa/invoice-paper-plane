package com.almandoub.nativeapp

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **الطباعة**: كل حاجة بتتطبع في مكان واحد — طابعة الإيصالات · طباعة ليبل · قالب الفاتورة
 * (الترتيب واللوجو والخط). بتيجي من بلاطة «الطباعة» في الإعدادات.
 *
 * شبكة بلاطات بنفس مقاس بلاطات الرئيسية، وكل بلاطة بتفتح شاشتها — مش أزرار مسطّحة.
 */
class PrintHubActivity : ChildActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        StoreInfo.refusalForPermission(this, "settings")?.let {
            setContentView(TextView(this).apply { text = it; textSize = 16f; setPadding(24, 48, 24, 24) })
            return
        }
        try {
            build()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun build() {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 24, 24, 96)
        }
        val scroll = ScrollView(this); scroll.addView(col)

        val tiles = ArrayList<View>()
        tiles.add(Tokens.tileButton(this, "طابعة الإيصالات", R.drawable.ic_print, Tokens.positive, Tokens.greenDark) {
            startActivity(Intent(this, com.almandoub.nativeapp.printing.PrintingSettingsActivity::class.java))
        })
        tiles.add(Tokens.tileButton(this, "طباعة ليبل", R.drawable.ic_label, Tokens.docOrder, Tokens.docOrderDark) {
            startActivity(Intent(this, LabelActivity::class.java))
        })
        tiles.add(Tokens.tileButton(this, "قالب الفاتورة", R.drawable.ic_template, Tokens.docQuote, Tokens.docQuoteDark) {
            startActivity(Intent(this, TemplateActivity::class.java))
        })
        addTileGrid(col, tiles)
        setContentView(scroll)
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun addTileGrid(col: LinearLayout, tiles: List<View>) {
        var i = 0
        while (i < tiles.size) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
            }
            val last = minOf(i + 3, tiles.size)
            for (j in i until last) {
                val lp = LinearLayout.LayoutParams(0, dp(Tokens.tileHeightDp), 1f)
                lp.setMargins(dp(4), dp(4), dp(4), dp(4))
                row.addView(tiles[j], lp)
            }
            for (k in (last - i) until 3) {
                val lp = LinearLayout.LayoutParams(0, dp(Tokens.tileHeightDp), 1f)
                lp.setMargins(dp(4), dp(4), dp(4), dp(4))
                row.addView(View(this), lp)
            }
            col.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            i += 3
        }
    }
}
