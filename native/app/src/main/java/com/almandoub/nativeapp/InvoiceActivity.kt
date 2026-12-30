package com.almandoub.nativeapp

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject

/** عرض فاتورة واحدة من القاعدة: الرأس والبنود. */
class InvoiceActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent.getStringExtra("id")
        val db = AndroidDb.get(this)

        val scroll = ScrollView(this)
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(28, 28, 28, 28)
        }
        scroll.addView(col)

        if (id == null) {
            col.addView(line("مفيش فاتورة"))
            setContentView(scroll)
            return
        }

        val json = db.invoiceJson(id)
        if (json == null) {
            col.addView(line("الفاتورة مش موجودة في القاعدة"))
            setContentView(scroll)
            return
        }

        val o = JSONObject(json)
        col.addView(title("فاتورة ${o.optString("number")}"))
        col.addView(line("العميل: ${o.optString("party_name")}"))
        col.addView(line("التاريخ: ${o.optString("created_at").take(10)}"))
        col.addView(line("النوع: ${o.optString("invoice_type")}"))
        col.addView(line("الإجمالي: ${fmt(o.optDouble("total", 0.0))}"))
        col.addView(line("المدفوع: ${fmt(o.optDouble("paid_amount", 0.0))}"))

        col.addView(title("البنود"))
        val lines = db.invoiceLines(id)
        if (lines.isEmpty()) col.addView(line("مفيش بنود محفوظة لهذه الفاتورة"))
        for (l in lines) col.addView(line(l))

        setContentView(scroll)
    }

    private fun title(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 20f
        setTypeface(typeface, android.graphics.Typeface.BOLD)
        setPadding(0, 16, 0, 8)
    }

    private fun line(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 16f
        gravity = Gravity.START
        setTextColor(Color.parseColor("#222222"))
        setPadding(0, 6, 0, 6)
    }
}
