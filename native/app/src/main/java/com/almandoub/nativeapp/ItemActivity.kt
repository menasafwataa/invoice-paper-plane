package com.almandoub.nativeapp

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** صنف واحد: الرصيد وتفصيله، وحركاته من المستندات والجرد. */
class ItemActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val started = SystemClock.uptimeMillis()
        val id = intent.getStringExtra("id")
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(28, 28, 28, 40)
        }
        val scroll = ScrollView(this)
        scroll.addView(col)

        val detail = try {
            id?.let { AndroidDb.get(this).itemDetail(it) }
        } catch (e: Throwable) {
            col.addView(line("مش قادر يقرا الصنف: ${e.message}"))
            setContentView(scroll)
            return
        }
        if (detail == null) {
            col.addView(line("الصنف مش موجود"))
            setContentView(scroll)
            return
        }

        col.addView(title(detail.name))
        if (!detail.unit.isNullOrBlank()) col.addView(line("الوحدة: ${detail.unit}"))

        col.addView(title("الرصيد"))
        col.addView(row("المعروض", fmt(detail.onHand)))
        col.addView(row("المخزّن في البرنامج", fmt(detail.stored)))
        col.addView(row("صافي حركة المستندات", fmt(detail.delta)))
        col.addView(
            small("المعروض = المخزّن + صافي حركة المستندات اللي لسه ما اتطبقتش على الرقم المخزّن (نفس قاعدة البرنامج).")
        )
        if (detail.minQty > 0) col.addView(row("حد الطلب", fmt(detail.minQty)))
        when {
            detail.onHand <= 0.0 -> col.addView(warn("خلص من المخزون"))
            detail.minQty > 0 && detail.onHand <= detail.minQty -> col.addView(warn("وصل حد الطلب"))
        }

        col.addView(title("حركات من المستندات (${detail.movements.size})"))
        if (detail.movements.isEmpty()) col.addView(small("مفيش مستندات حرّكت الصنف ده في الملف"))
        for (m in detail.movements) {
            val note = if (m.alreadyApplied) " · محسوبة في المخزّن" else ""
            col.addView(line("${m.date} · ${m.label} ${m.number} · ${fmt(m.effect)}$note"))
        }

        if (detail.countRows.isNotEmpty()) {
            col.addView(title("جرد (${detail.countRows.size})"))
            for (m in detail.countRows) col.addView(line("${m.date} · جرد · ${fmt(m.effect)}"))
        }

        col.addView(small("فتح الشاشة: ${SystemClock.uptimeMillis() - started} مللي"))
        setContentView(scroll)
    }

    private fun title(t: String): TextView = TextView(this).apply {
        text = t; textSize = 20f; setTypeface(typeface, Typeface.BOLD); setPadding(0, 20, 0, 8)
    }

    private fun line(t: String): TextView = TextView(this).apply {
        text = t; textSize = 16f; setTextColor(Color.parseColor("#222222")); setPadding(0, 5, 0, 5)
    }

    private fun row(label: String, value: String): TextView = TextView(this).apply {
        text = "$label:  $value"; textSize = 17f; setTextColor(Color.parseColor("#111111")); setPadding(0, 6, 0, 6)
    }

    private fun warn(t: String): TextView = TextView(this).apply {
        text = t; textSize = 16f; setTextColor(Color.parseColor("#B00020")); setPadding(0, 8, 0, 8)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t; textSize = 13f; setTextColor(Color.parseColor("#666666")); setPadding(0, 10, 0, 4)
    }
}
