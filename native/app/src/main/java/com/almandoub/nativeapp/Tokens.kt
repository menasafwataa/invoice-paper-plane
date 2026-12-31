package com.almandoub.nativeapp

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView

/**
 * **كل الألوان والمقاسات في مكان واحد** — الشاشات ما بتنطقش لون ولا مقاس بنفسها.
 * الثيم الجديد بيتغيّر هنا بس، والشاشات بتفضل زي ما هي.
 *
 * قواعد مينا اللي الثيم ما يكسرهاش:
 * - **الأرقام أعلى حاجة في الشاشة**: `number` أكبر من أي نص تاني.
 * - **صفر صور، صفر بلور، صفر حركة**: كل حاجة رسم بسيط (خلفية لون + حدود).
 */
object Tokens {

    // ——— الألوان: أسماء وظيفية، مش أسماء ألوان، عشان التبديل يبقى في مكان واحد ———
    val bg = Color.parseColor("#FFFFFF")
    val surface = Color.parseColor("#FFFFFF")
    val surfaceAlt = Color.parseColor("#F4F6F8")
    val textPrimary = Color.parseColor("#111111")
    val textBody = Color.parseColor("#333333")
    val textSecondary = Color.parseColor("#555555")
    val textMuted = Color.parseColor("#666666")
    val textFaint = Color.parseColor("#444444")
    val accent = Color.parseColor("#8a4b00")
    val positive = Color.parseColor("#1B7F3B")
    val negative = Color.parseColor("#B00020")
    val warning = Color.parseColor("#8a4b00")
    val border = Color.parseColor("#E2E6EA")
    val barBg = Color.parseColor("#222222")

    // ——— المقاسات ———
    /** الأرقام: أكبر نص في أي شاشة. */
    const val number = 26f
    const val numberSmall = 20f
    const val title = 19f
    const val body = 17f
    const val label = 15f
    const val small = 13f
    const val caption = 11f

    // ——— الشكل ———
    const val cornerDp = 14f
    const val borderDp = 1f
    const val padDp = 12
    const val gapDp = 8

    /** بلاطة: خلفية + حدود + زوايا. مفيش ظل ولا بلور — الرسم كله لون وحد. */
    fun tile(context: Context, fill: Int = surfaceAlt): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerDp * context.resources.displayMetrics.density
            setColor(fill)
            setStroke((borderDp * context.resources.displayMetrics.density).toInt(), border)
        }

    fun card(context: Context): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        background = tile(context)
        val p = (padDp * context.resources.displayMetrics.density).toInt()
        setPadding(p, p, p, p)
    }

    /** رقم: الخط العريض هو اللي بيخلي الرقم هو الصوت الأعلى في الشاشة. */
    fun numberView(context: Context, text: String, size: Float = number, color: Int = textPrimary): TextView =
        TextView(context).apply {
            this.text = text
            textSize = size
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(color)
        }

    fun labelView(context: Context, text: String, color: Int = textMuted): TextView =
        TextView(context).apply {
            this.text = text
            textSize = label
            setTextColor(color)
        }

    fun captionView(context: Context, text: String): TextView =
        TextView(context).apply {
            this.text = text
            textSize = small
            setTextColor(textMuted)
        }

    /** شريحة أيقونة: مربع لون + حرف/رمز — بدل أي صورة. */
    fun iconChip(context: Context, symbol: String): TextView = TextView(context).apply {
        text = symbol
        textSize = body
        gravity = android.view.Gravity.CENTER
        setTextColor(surface)
        background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerDp * context.resources.displayMetrics.density
            setColor(accent)
        }
        val s = (36 * context.resources.displayMetrics.density).toInt()
        layoutParams = LinearLayout.LayoutParams(s, s)
    }

    fun rtl(view: View) {
        view.layoutDirection = View.LAYOUT_DIRECTION_RTL
    }
}
