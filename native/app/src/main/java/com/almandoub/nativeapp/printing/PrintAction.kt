package com.almandoub.nativeapp.printing

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import com.almandoub.nativeapp.Tokens

/**
 * **دوسة الطباعة**: لو فيه طابعة متظبطة، الورقة بتروح لها على طول — من غير شاشة طباعة أندرويد
 * ومن غير أي سؤال. لو مفيش، بتفتح إعدادات الطباعة بدل ما الطبعة تضيع.
 *
 * التقدّم بيبان في شريط صغير تحت الشاشة (مش نافذة بتمنع الشغل)، والنتيجة توست أو رسالة فيها
 * «جرب تاني».
 */
object PrintAction {

    fun print(activity: Activity, doc: ReceiptDoc) {
        if (!PrinterStore.configured(activity)) {
            Toast.makeText(activity, "اختار الطابعة الأول — دوسة واحدة", Toast.LENGTH_LONG).show()
            activity.startActivity(Intent(activity, PrintingSettingsActivity::class.java))
            return
        }
        val overlay = progressBar(activity)
        PrintService.print(
            activity,
            doc,
            onProgress = { percent -> overlay?.text = "بيبعت للطابعة… $percent٪" },
            onResult = { result ->
                overlay?.let { remove(activity, it) }
                val toast = SheetPrintCopy.thermalToastFor(result.ok, result.confirmed)
                if (toast != null) {
                    Toast.makeText(activity, toast, Toast.LENGTH_SHORT).show()
                } else {
                    failed(activity, doc, result.message)
                }
            },
        )
    }

    private fun failed(activity: Activity, doc: ReceiptDoc, message: String) {
        if (activity.isFinishing) return
        Tokens.dialog(activity)
            .setTitle("الطباعة ما تمتش")
            .setMessage(message)
            .setNegativeButton("قفل", null)
            .setPositiveButton("جرب تاني") { _, _ -> print(activity, doc) }
            .show()
    }

    private fun progressBar(activity: Activity): TextView? {
        val root = activity.findViewById<ViewGroup>(android.R.id.content) ?: return null
        val d = activity.resources.displayMetrics.density
        val view = TextView(activity).apply {
            text = "بيبعت للطابعة…"
            textSize = 14f
            setTextColor(Color.WHITE)
            setPadding((14 * d).toInt(), (8 * d).toInt(), (14 * d).toInt(), (8 * d).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 12 * d
                setColor(Color.parseColor("#CC10433F"))
            }
        }
        val params = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL,
        ).apply { bottomMargin = (24 * d).toInt() }
        root.addView(view, params)
        return view
    }

    private fun remove(activity: Activity, view: TextView) {
        try {
            (view.parent as? ViewGroup)?.removeView(view)
        } catch (ignored: Throwable) {
        }
    }
}
