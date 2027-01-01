package com.almandoub.nativeapp

import android.app.Activity
import android.graphics.Typeface
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView

/**
 * **سجل الحركات جوه المستند**: سطر لكل حقل اتغيّر — مين، إمتى، من كام لكام.
 * بيقرا من `activity_log` في القاعدة، والأحدث فوق. لو مفيش صفوف بيرجع `null`
 * عشان الشاشة ما تعرضش عنوان فاضي.
 */
object ActivityLogView {

    fun build(activity: Activity, docId: String): View? {
        val store = try {
            AndroidDb.get(activity)
        } catch (e: Throwable) {
            return null
        }
        val entries = try {
            store.logFor(docId)
        } catch (e: Throwable) {
            return null
        }
        if (entries.isEmpty()) return null

        val box = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, 26, 0, 0)
        }
        box.addView(TextView(activity).apply {
            text = "سجل الحركات (" + entries.size + ")"
            textSize = 17f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Tokens.textPrimary)
            setPadding(0, 0, 0, 6)
        })
        for (e in entries) box.addView(TextView(activity).apply {
            text = describe(e)
            textSize = 13f
            setTextColor(Tokens.textSecondary)
            setPadding(0, 5, 0, 5)
        })
        return box
    }

    /** «٢٦-١٢-٢٠٢٦ · ١٤:٣٠ · إنشاء · المستند: اتحفظ» — كل رقم معزول LTR. */
    private fun describe(e: BackupStore.LogEntry): String {
        val stamp = stampText(e.atIso)
        val action = e.action.ifBlank { "تعديل" }
        val field = e.field.ifBlank { "المستند" }
        val before = e.oldValue
        val after = e.newValue
        // **بالكلام مش بسهم**: في نص عربي السهم بيتقلب، فـ«كان/بقى» ما تلغبطش القارئ.
        val move = when {
            before.isNullOrBlank() && after.isNullOrBlank() -> ""
            before.isNullOrBlank() -> ": " + after
            after.isNullOrBlank() -> ": كان " + before + " · اتشال"
            else -> ": كان " + before + " · بقى " + after
        }
        val who = if (e.who.isBlank() || e.who == "محلي") "" else " · " + e.who
        return if (stamp.isBlank()) action + " · " + field + move + who
        else stamp + " · " + action + " · " + field + move + who
    }

    /** اليوم بالقاهرة `dd-MM-yyyy` والساعة `HH:mm`، كل واحد في عزل اتجاه لوحده. */
    fun stampText(atIso: String): String {
        if (atIso.isBlank()) return ""
        val day = dateText(atIso)
        val time = try {
            val instant = java.time.Instant.parse(atIso)
            val local = instant.atZone(BackupStore.CAIRO).toLocalTime()
            "\u2066" + String.format(java.util.Locale.US, "%02d:%02d", local.hour, local.minute) + "\u2069"
        } catch (e: Throwable) {
            ""
        }
        return if (time.isBlank()) day else day + " · " + time
    }
}
