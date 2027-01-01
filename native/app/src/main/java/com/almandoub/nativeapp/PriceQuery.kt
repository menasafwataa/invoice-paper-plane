package com.almandoub.nativeapp

import android.app.Activity
import android.graphics.Typeface
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **استعلام سعر الصنف**: قايمة كل مرة اشترينا فيها الصنف من فواتير الشراء الفعلية —
 * التاريخ والمورد والسعر والكمية، الأحدث الأول. فوقهم ملخّص: آخر سعر · أقل سعر · متوسط آخر ٣.
 *
 * بتتفتح من كارت الصنف ومن سطر الفاتورة. ٢٠ سطر الأول و«المزيد» بيزوّد ٢٠، وكل صفحة
 * استعلام واحد على القاعدة — مش لفّة في الرام.
 */
object PriceQuery {

    /** صفحة القايمة: ٢٠ سطر الأول، و«المزيد» بيزوّد ٢٠. */
    private const val PRICE_PAGE = 20

    /**
     * **قايمة استعلام السعر**: ٢٠ سطر الأول و«المزيد» بيزوّد ٢٠.
     * الأرقام من `purchasePriceSummary` و`purchasePricePage` — استعلام واحد لكل صفحة،
     * مش لفّة في الرام، عشان صنف عنده ٥٠٠ فاتورة شراء ما يعلّقش الشاشة.
     */
    private fun dp(activity: Activity, v: Int): Int = (v * activity.resources.displayMetrics.density).toInt()

    fun show(activity: Activity, db: BackupStore, productId: String, productName: String) {
        val summary = db.purchasePriceSummary(productId)
        val list = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL; layoutDirection = View.LAYOUT_DIRECTION_RTL }
        val scroll = ScrollView(activity).apply { addView(list) }
        if (summary == null) {
            list.addView(TextView(activity).apply {
                text = "مفيش مشتريات مسجلة للصنف ده"
                textSize = 15f
                setTextColor(Tokens.textSecondary)
                setPadding(8, 24, 8, 24)
            })
        } else {
            val stats = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                background = Tokens.plate(activity, Tokens.surface, Tokens.border)
                setPadding(dp(activity, 12), dp(activity, 10), dp(activity, 12), dp(activity, 14))
            }
            stats.addView(Tokens.captionView(activity, "آخر سعر · أقل سعر · متوسط آخر ٣  (${summary.count} مرة شراء)"))
            stats.addView(Tokens.numberView(activity, Tokens.money(summary.last), Tokens.statNumber, Tokens.textPrimary))
            val row = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
            row.addView(Tokens.labelView(activity, "أقل ${Tokens.money(summary.lowest)}"), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(Tokens.labelView(activity, "متوسط ${Tokens.money(summary.avgLast3)}"), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            stats.addView(row)
            list.addView(stats, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(activity, 8) })

            var offset = 0
            val more = Tokens.action(activity, "").apply { text = "المزيد" }
            fun loadPage() {
                val page = db.purchasePricePage(productId, offset, PRICE_PAGE)
                offset += page.size
                for (h in page) {
                    val card = LinearLayout(activity).apply {
                        orientation = LinearLayout.VERTICAL
                        background = Tokens.plate(activity, Tokens.surface, Tokens.border)
                        setPadding(dp(activity, 12), dp(activity, 8), dp(activity, 12), dp(activity, 12))
                    }
                    val top = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
                    top.addView(TextView(activity).apply {
                        text = h.supplier.ifBlank { "بدون مورد" }
                        textSize = Tokens.rowTitle
                        setTypeface(typeface, Typeface.BOLD)
                        setTextColor(Tokens.textPrimary)
                    }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                    top.addView(TextView(activity).apply {
                        text = Tokens.money(h.price)
                        textSize = Tokens.rowNumber
                        setTypeface(typeface, Typeface.BOLD)
                        setTextColor(Tokens.textPrimary)
                    })
                    card.addView(top)
                    card.addView(Tokens.captionView(activity, Tokens.ltr(h.date) + "  ·  " + productName + "  ·  كمية " + Paper.qtyText(h.qty)))
                    list.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(activity, 6) })
                }
                // الزرار يفضل آخر حاجة، ويختفي لما مفيش صفحات تانية.
                if (list.indexOfChild(more) >= 0) list.removeView(more)
                if (offset < summary.count) list.addView(more)
            }
            more.setOnClickListener { loadPage() }
            loadPage()
        }
        Tokens.dialog(activity)
            .setTitle("استعلام سعر · " + productName)
            .setView(scroll)
            .setNegativeButton("تمام", null)
            .show()
    }

}
