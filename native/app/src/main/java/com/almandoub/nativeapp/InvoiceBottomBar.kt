package com.almandoub.nativeapp

import android.app.Activity
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * **شريط الفاتورة السفلي + لوحة الأدوات** (شكل مينا، ٢ يناير ٢٠٢٧).
 *
 * الشكل من الصورة اللي بعتها:
 * · فوق: بلوك من خانتين — **القطع** (ضيقة، يمين) و**الإجمالي** (واسعة، شمال)، بإطار رفيع.
 * · تحت: **أدوات · استيراد · صوت · باركود** أزرار دائرية (أيقونة فوقها ونص تحتها)،
 *   و**دفع** زرار عريض بلون الأكسنت في آخر الشريط.
 * · «أدوات» بتفتح **لوحة من فوق** فيها ٦ خانات ٣×٢ وزرار إغلاق ✕.
 *
 * الشريط **ثابت تحت الشاشة** (مش جوه السكرول)، والقراءة والكتابة في الفاتورة زي ما هي —
 * الكلاس ده بيرسم وبيبلّغ، ومش بيحسب أي رقم.
 */
class InvoiceBottomBar(private val activity: Activity) {

    /** خلية في لوحة الأدوات: أيقونة + نص + اللي بتعمله. */
    class Tool(val label: String, val iconRes: Int, val onClick: () -> Unit)

    private val qtyValue: TextView
    private val totalValue: TextView

    /** الشريط كامل (البلوك + الأزرار) — بيتحط تحت السكرول. */
    val view: LinearLayout

    // ——— الأفعال: الشاشة اللي بتملك الفاتورة هي اللي بتحطها ———
    var onTools: (() -> Unit)? = null
    var onImport: (() -> Unit)? = null
    var onVoice: (() -> Unit)? = null
    var onBarcode: (() -> Unit)? = null
    var onPay: (() -> Unit)? = null

    /** بكسل من dp — دالة في الكلاس عشان تتستخدم في بناء الشريط كله. */
    private fun px(v: Int): Int = (v * activity.resources.displayMetrics.density).toInt()

    init {

        // ——— بلوك القطع والإجمالي ———
        val totals = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            background = Tokens.plate(activity, Tokens.surface, Tokens.border)
            setPadding(px(2), px(2), px(2), px(2))
        }
        qtyValue = bigNumber()
        totalValue = bigNumber()
        // **القطع أصغر على اليمين، والإجمالي أوسع** — زي الصورة بالحرف.
        totals.addView(cell("القطع", qtyValue), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        totals.addView(cell("الإجمالي", totalValue, showCurrency = true), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 2.2f))

        // ——— صف الأزرار ———
        val bar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(8), px(8), px(8), px(8))
            setBackgroundColor(Tokens.bg)
        }
        bar.addView(roundButton("أدوات", R.drawable.ic_settings) { onTools?.invoke() },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(roundButton("استيراد", R.drawable.ic_sheet) { onImport?.invoke() },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(roundButton("صوت", R.drawable.ic_visits) { onVoice?.invoke() },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(roundButton("باركود", R.drawable.ic_scan_camera) { onBarcode?.invoke() },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        // **دفع**: زرار عريض بلون الأكسنت في آخر الشريط.
        val pay = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER
            background = Tokens.plate(activity, Tokens.accent, Tokens.accentDark)
            setPadding(px(14), px(10), px(14), px(10))
            isClickable = true
            isFocusable = true
            setOnClickListener { onPay?.invoke() }
        }
        pay.addView(TextView(activity).apply {
            text = "دفع"
            textSize = 17f
            setTypeface(Typeface.DEFAULT_BOLD)
            setTextColor(Tokens.surface)
        })
        pay.addView(android.widget.ImageView(activity).apply {
            setImageResource(R.drawable.ic_vouchers)
            setColorFilter(Tokens.surface)
            contentDescription = "دفع"
        }, LinearLayout.LayoutParams(px(20), px(20)).apply { marginStart = px(8) })
        bar.addView(pay, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.9f))

        view = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            addView(totals, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
    }

    /** رقم القطع — نفس نص الورق (`Paper.qtyText`). */
    fun setQty(text: String) {
        qtyValue.text = text
    }

    /** الإجمالي — نفس نص `Paper.money`. */
    fun setTotal(text: String) {
        totalValue.text = text
    }

    private fun bigNumber(): TextView = TextView(activity).apply {
        text = "0"
        textSize = 18f
        setTypeface(Typeface.DEFAULT_BOLD)
        setTextColor(Tokens.textPrimary)
        setPadding(0, px(2), 0, px(4))
    }

    private fun cell(label: String, value: TextView, showCurrency: Boolean = false): LinearLayout =
        LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(px(6), px(6), px(6), px(6))
            addView(TextView(activity).apply {
                text = label
                textSize = 12f
                setTextColor(Tokens.textSecondary)
            })
            addView(value)
            // **رمز العملة تحت الرقم** زي الصورة — من `Currency.symbol` مش محفور في الكود.
            if (showCurrency) addView(TextView(activity).apply {
                text = Currency.symbol
                textSize = 11f
                setTextColor(Tokens.textSecondary)
            })
        }

    private fun roundButton(label: String, iconRes: Int, onClick: () -> Unit): LinearLayout =
        LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            isClickable = true
            isFocusable = true
            setPadding(px(2), px(2), px(2), px(2))
            setOnClickListener { onClick() }
            val circle = FrameLayout(activity).apply {
                background = android.graphics.drawable.GradientDrawable().apply {
                    shape = android.graphics.drawable.GradientDrawable.OVAL
                    setColor(Tokens.surface)
                    setStroke(px(1), Tokens.border)
                }
            }
            circle.addView(android.widget.ImageView(activity).apply {
                setImageResource(iconRes)
                setColorFilter(Tokens.textPrimary)
                contentDescription = label
            }, FrameLayout.LayoutParams(px(20), px(20), Gravity.CENTER))
            addView(circle, LinearLayout.LayoutParams(px(42), px(42)))
            addView(TextView(activity).apply {
                text = label
                textSize = 11f
                setTextColor(Tokens.textSecondary)
                setPadding(0, px(4), 0, 0)
            })
        }

    /**
     * **لوحة الأدوات**: بتطلع من فوق الشاشة على خلفية معتمة، ٣×٢، وزرار ✕.
     * بتتقفل بالضغط على الخلفية أو على ✕.
     */
    fun showTools(tools: List<Tool>) {
        val d = activity.resources.displayMetrics.density
        fun px(v: Int) = (v * d).toInt()
        val decor = activity.window.decorView as? ViewGroup ?: return

        val overlay = FrameLayout(activity).apply { setBackgroundColor(0x99000000.toInt()) }
        val panel = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setBackgroundColor(Tokens.surface)
            setPadding(px(12), px(8), px(12), px(14))
        }

        // صف العنوان: «أدوات» يمين و✕ شمال.
        val head = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(4), px(4), px(4), px(10))
        }
        head.addView(TextView(activity).apply {
            text = "أدوات"
            textSize = 19f
            setTypeface(Typeface.DEFAULT_BOLD)
            setTextColor(Tokens.textPrimary)
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val close = TextView(activity).apply {
            text = "✕"
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setPadding(px(10), px(4), px(10), px(4))
            setOnClickListener { (overlay.parent as? ViewGroup)?.removeView(overlay) }
        }
        head.addView(close)
        panel.addView(head)

        var i = 0
        while (i < tools.size) {
            val row = LinearLayout(activity).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
            }
            for (j in i until minOf(i + 3, tools.size)) {
                val t = tools[j]
                val cell = LinearLayout(activity).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER
                    isClickable = true
                    isFocusable = true
                    setPadding(px(4), px(12), px(4), px(12))
                    setOnClickListener {
                        (overlay.parent as? ViewGroup)?.removeView(overlay)
                        t.onClick()
                    }
                    addView(android.widget.ImageView(activity).apply {
                        setImageResource(t.iconRes)
                        setColorFilter(Tokens.textPrimary)
                        contentDescription = t.label
                    }, LinearLayout.LayoutParams(px(24), px(24)))
                    addView(TextView(activity).apply {
                        text = t.label
                        textSize = 13f
                        setTextColor(Tokens.textPrimary)
                        setPadding(0, px(6), 0, 0)
                    })
                }
                row.addView(cell, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            }
            panel.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            i += 3
        }

        overlay.setOnClickListener { (overlay.parent as? ViewGroup)?.removeView(overlay) }
        overlay.addView(panel, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP))
        decor.addView(overlay, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }
}
