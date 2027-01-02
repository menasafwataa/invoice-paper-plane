package com.almandoub.nativeapp

import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **شاشة «الحسابات»** (٢ يناير ٢٠٢٧، تصميم مينا): هَب بأربع كروت وزرارين.
 *
 * مفيش كارت جديد ومفيش شاشة جديدة للبيانات: كل كارت بيفتح شاشة موجودة أصلًا
 * (`PartiesActivity` بنوع customer/supplier · `CustodyActivity` · `ReportScreenActivity` بنوع
 * AGING)، والزرارين بيستخدموا كشف الحسابات الموجود ([PartySummary]) — طباعة أو مشاركة PDF.
 */
class AccountsActivity : ChildActivity() {

    private val blue = Color.parseColor("#1E5BC6")
    private val olive = Color.parseColor("#557A1F")
    private val red = Color.parseColor("#C62828")
    private val green = Color.parseColor("#0E6B3E")
    private val mint = Color.parseColor("#D8EFE6")
    private val ink = Color.parseColor("#1B2B33")

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setBackgroundColor(Tokens.cream1)
            setPadding(dp(16), dp(16), dp(16), dp(24))
        }

        root.addView(TextView(this).apply {
            text = "الحسابات"
            textSize = 22f
            setTextColor(ink)
            setTypeface(Fonts.weight(this@AccountsActivity, Fonts.BOLD))
            setPadding(0, dp(4), 0, dp(14))
        })

        root.addView(card(R.drawable.ic_accounts, blue, "العملاء", "حسابات العملاء وكشوف الحساب والمستحقات") {
            startActivity(Intent(this, PartiesActivity::class.java).putExtra("kind", "customer"))
        })
        root.addView(card(R.drawable.ic_supplier, olive, "الموردين", "حسابات الموردين وكشوف الحساب والمستحقات") {
            startActivity(Intent(this, PartiesActivity::class.java).putExtra("kind", "supplier"))
        })
        root.addView(card(R.drawable.ic_custody, red, "العهدة والسلف", "صندوق نقدية كل مندوب وتسوياته") {
            startActivity(Intent(this, CustodyActivity::class.java))
        })

        root.addView(card(R.drawable.ic_ledger, green, "التحصيلات وأعمار الديون", "من يتأخر في السداد ومنذ متى، مع تذكير واتساب") {
            startActivity(
                Intent(this, ReportScreenActivity::class.java)
                    .putExtra("kind", Reports.Kind.AGING.name)
                    .putExtra("from", "2000-01-01")
                    .putExtra("to", "2100-01-01"),
            )
        })

        // **الطباعة والمشاركة آخر حاجة تحت** (قرار مينا، ٢ يناير ٢٠٢٧): بعد الكروت الأربعة،
        // مش بينهم — الكروت هي اللي بتتقري الأول.
        root.addView(wideButton(R.drawable.ic_print, "طباعة كشف كل العملاء والموردين (إجمالي)", share = false))
        root.addView(wideButton(R.drawable.ic_pdf, "مشاركة الكشف PDF", share = true))

        setContentView(ScrollView(this).apply { addView(root) })
    }

    /** كارت كبير: أيقونة دايرة على اليمين، عنوان وسطر وصف، وسهم على الشمال. */
    private fun card(icon: Int, circle: Int, title: String, desc: String, onClick: () -> Unit): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
            background = Tokens.plate(this@AccountsActivity, Tokens.surface, Tokens.border)
            setPadding(dp(16), dp(18), dp(16), dp(18))
            isClickable = true
            setOnClickListener { onClick() }
        }
        row.addView(circleIcon(icon, circle))
        val text = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), 0, dp(8), 0)
        }
        text.addView(TextView(this).apply {
            this.text = title
            textSize = 18f
            setTextColor(ink)
            setTypeface(Fonts.weight(this@AccountsActivity, Fonts.BOLD))
        })
        text.addView(TextView(this).apply {
            this.text = desc
            textSize = 13.5f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(4), 0, 0)
        })
        row.addView(text, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(TextView(this).apply {
            this.text = "‹"
            textSize = 30f
            setTextColor(Tokens.textMuted)
        })
        return row.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                .apply { setMargins(0, 0, 0, dp(14)) }
        }
    }

    private fun circleIcon(icon: Int, circle: Int): View {
        val size = dp(64)
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(circle)
            }
        }
        box.addView(ImageView(this).apply {
            setImageResource(icon)
            setColorFilter(Color.WHITE)
        }, LinearLayout.LayoutParams(dp(32), dp(32)))
        box.layoutParams = LinearLayout.LayoutParams(size, size)
        return box
    }

    /** زرار عريض أخضر فاتح (زي التصميم) — طباعة الكشف أو مشاركته PDF. */
    private fun wideButton(icon: Int, label: String, share: Boolean): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(14).toFloat()
                setColor(mint)
            }
            setPadding(dp(16), dp(16), dp(16), dp(16))
            isClickable = true
            setOnClickListener { runSummary(share) }
        }
        row.addView(ImageView(this).apply {
            setImageResource(icon)
            setColorFilter(Tokens.accentDark)
        }, LinearLayout.LayoutParams(dp(22), dp(22)))
        row.addView(TextView(this).apply {
            text = label
            textSize = 15f
            setTextColor(Tokens.accentDark)
            setTypeface(Fonts.weight(this@AccountsActivity, Fonts.BOLD))
            gravity = Gravity.CENTER
            setPadding(dp(10), 0, dp(10), 0)
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        return row.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                .apply { setMargins(0, 0, 0, dp(14)) }
        }
    }

    /**
     * **الكشف محتاج القاعدة** — بتفتح في الخلفية (نفس مسار `openDb`) والكشف بيتبني بعدها.
     * لو الفتح فشل بيطلع نفس السطر اللي في شاشة الفاتورة، مش رسالة فاضية.
     */
    private fun runSummary(share: Boolean) {
        AndroidDb.getAsync(this) { store ->
            runOnUiThread {
                PartySummary.output(
                    this,
                    store,
                    share,
                    listOf(
                        PartySummary.Section(
                            "العملاء",
                            BackupStore.PartyFilter(kind = "customer", hideZero = false),
                        ),
                        PartySummary.Section(
                            "الموردين",
                            BackupStore.PartyFilter(kind = "supplier", hideZero = false),
                        ),
                    ),
                )
            }
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
}
