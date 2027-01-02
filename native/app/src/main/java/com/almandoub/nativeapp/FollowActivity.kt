package com.almandoub.nativeapp

import android.content.Intent
import android.net.Uri
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **شاشة «تابعنا»** (٢ يناير ٢٠٢٧، من البرنامج القديم): حسابات البرنامج على المنصات،
 * وأيقونة كل منصة بلونها الأصلي. مكانها جوّه «عن البرنامج» ([AboutActivity]).
 *
 * كل صف بيفتح المتصفح — ومفيش أي حاجة بتتفتح غير لما المستخدم يدوس.
 */
class FollowActivity : ChildActivity() {

    /** **صفحة فيسبوك**: العنوان معروف («برنامج مندوبي المبيعات») واللينك لسه ما اتحددش —
     *  نفس الفراغ اللي في [AboutActivity]، وبيتقال للمستخدم بدل زرار مايعملش حاجة. */
    private companion object {
        const val FACEBOOK_URL = ""
    }

    private data class Platform(val name: String, val handle: String, val icon: Int, val url: String)

    private val platforms = listOf(
        Platform("تيك توك", "@almandoubapp", R.drawable.ic_tiktok, "https://www.tiktok.com/@almandoubapp"),
        Platform("فيسبوك", "برنامج مندوبي المبيعات", R.drawable.ic_facebook, FACEBOOK_URL),
        Platform("إنستجرام", "@almandoubapp", R.drawable.ic_instagram, "https://www.instagram.com/almandoubapp"),
        Platform("يوتيوب — ايس جولد", "@icegoldapp", R.drawable.ic_youtube, "https://www.youtube.com/@icegoldapp"),
    )

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setBackgroundColor(Tokens.cream1)
            setPadding(dp(16), dp(16), dp(16), dp(24))
        }
        root.addView(TextView(this).apply {
            text = "تابعنا"
            textSize = 22f
            setTextColor(Tokens.textPrimary)
            setTypeface(Fonts.weight(this@FollowActivity, Fonts.BOLD))
            setPadding(0, dp(4), 0, dp(14))
        })

        // **كارت واحد بأربع صفوف** زي القديم، وفواصل رفيعة بينهم.
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Tokens.plate(this@FollowActivity, Tokens.surface, Tokens.border)
        }
        platforms.forEachIndexed { i, p ->
            if (i > 0) card.addView(View(this).apply {
                setBackgroundColor(Tokens.border)
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))
            card.addView(row(p))
        }
        root.addView(card)

        root.addView(TextView(this).apply {
            text = "الروابط بتفتح في المتصفح وتحتاج إنترنت."
            textSize = 13f
            setTextColor(Tokens.textMuted)
            gravity = Gravity.CENTER
            setPadding(0, dp(14), 0, 0)
        })

        setContentView(ScrollView(this).apply { addView(root) })
    }

    private fun row(p: Platform): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(16), dp(16), dp(16))
            isClickable = true
            setOnClickListener { open(p) }
        }
        row.addView(ImageView(this).apply { setImageResource(p.icon) }, LinearLayout.LayoutParams(dp(34), dp(34)))
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), 0, dp(8), 0)
        }
        col.addView(TextView(this).apply {
            text = p.name
            textSize = 17f
            setTextColor(Tokens.textPrimary)
            setTypeface(Fonts.weight(this@FollowActivity, Fonts.BOLD))
        })
        col.addView(TextView(this).apply {
            text = p.handle
            textSize = 13.5f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(4), 0, 0)
        })
        row.addView(col, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(TextView(this).apply {
            text = "‹"
            textSize = 30f
            setTextColor(Tokens.textMuted)
        })
        return row
    }

    /** **اللينك الفاضي بيتقال عليه** بدل ما الزرار يعمل حاجة ومايحصلش حاجة. */
    private fun open(p: Platform) {
        if (p.url.isBlank()) {
            Tokens.dialog(this)
                .setMessage("لينك ${p.name} لسه ما اتظبطش — هيتضاف قريب.")
                .setPositiveButton("تمام", null)
                .show()
            return
        }
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(p.url)))
        } catch (e: Throwable) {
            Tokens.dialog(this).setMessage("مش قادر أفتح المتصفح: ${e.message}").setPositiveButton("تمام", null).show()
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
}
