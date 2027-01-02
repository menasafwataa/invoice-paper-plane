package com.almandoub.nativeapp

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **الإعدادات**: شبكة بلاطات زي الرئيسية بالحرف (قرار مينا، ٢ يناير ٢٠٢٧) — كل بلاطة بتفتح
 * **شاشة** فيها كل حاجة تخصها، مش إجراء بيتنفّذ على طول ومش كروت مسطّحة:
 *
 * النسخة الاحتياطية · الطباعة · الفريق والأدوار · رسائل واتساب · قوايم الأسعار · سجل النشاط ·
 * التشخيص · عن البرنامج · البرنامج والتفعيل.
 *
 * الاستيراد والتصدير والنسخ **جوّه «النسخة الاحتياطية»**، والطباعة والتاريخ جوّه شاشاتها —
 * والرئيسية بقت للشغل اليومي.
 */
class SettingsActivity : ChildActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **البوابة** (١ يناير ٢٠٢٧): الإعدادات بتغيّر نسبة الضريبة والعملة وملاحظة الفاتورة،
        // والصلاحية `settings` مقفولة على المندوب والمشرف — والشاشة كانت بتفتح لأي دور.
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

        // **دورك** سطر واحد فوق: الدور بيتغيّر من «الفريق والأدوار» برقم سري — مش من هنا.
        col.addView(TextView(this).apply {
            text = "دورك: " + StoreInfo.roleOf(this@SettingsActivity).label
            textSize = 15f
            setTextColor(Tokens.textSecondary)
            setPadding(4, 4, 4, 12)
        })

        val tiles = ArrayList<View>()
        tiles.add(Tokens.tileButton(this, "النسخة الاحتياطية", R.drawable.ic_backup, Tokens.negative, Tokens.coralDark) {
            startActivity(Intent(this, BackupActivity::class.java))
        })
        tiles.add(Tokens.tileButton(this, "الطباعة", R.drawable.ic_print, Tokens.positive, Tokens.greenDark) {
            startActivity(Intent(this, PrintHubActivity::class.java))
        })
        tiles.add(Tokens.tileButton(this, "الفريق والأدوار", R.drawable.ic_accounts, Tokens.purchase, Tokens.violetDark) {
            startActivity(Intent(this, TeamActivity::class.java))
        })
        tiles.add(Tokens.tileButton(this, "رسائل واتساب", R.drawable.ic_chat, Tokens.accent, Tokens.accentDark) {
            startActivity(Intent(this, MessagesActivity::class.java))
        })
        tiles.add(Tokens.tileButton(this, "قوايم الأسعار", R.drawable.ic_percent, Tokens.warning, Tokens.mangoDark) {
            startActivity(Intent(this, PriceListsActivity::class.java))
        })
        tiles.add(Tokens.tileButton(this, "سجل النشاط", R.drawable.ic_activity, Tokens.navy1, Tokens.navy2) {
            startActivity(Intent(this, ActivityLogActivity::class.java))
        })
        tiles.add(Tokens.tileButton(this, "التشخيص", R.drawable.ic_diagnose, Tokens.info, Tokens.skyDark) {
            startActivity(Intent(this, DiagnosticsActivity::class.java))
        })
        tiles.add(Tokens.tileButton(this, "عن البرنامج", R.drawable.ic_shield, Tokens.docOrder, Tokens.docOrderDark) {
            startActivity(Intent(this, AboutActivity::class.java))
        })
        // **الأمان** (قرار مينا ٢ يناير ٢٠٢٧): رقم سري · بصمة · رقم الحذف · إخفاء المبالغ · القفل.
        tiles.add(Tokens.tileButton(this, "الأمان", R.drawable.ic_shield, Tokens.negativeDark, Tokens.coralDark) {
            startActivity(Intent(this, SecurityActivity::class.java))
        })
        tiles.add(Tokens.tileButton(this, "البرنامج والتفعيل", R.drawable.ic_settings, Tokens.docQuote, Tokens.docQuoteDark) {
            startActivity(Intent(this, ProgramSettingsActivity::class.java))
        })
        addTileGrid(col, tiles)
        setContentView(scroll)
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    /** **صفوف من تلاتة** بنفس مقاس الرئيسية: ارتفاع ثابت، والسطر الناقص بيتكمّل بفراغات. */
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
