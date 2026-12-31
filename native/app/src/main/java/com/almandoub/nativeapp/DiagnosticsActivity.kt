package com.almandoub.nativeapp

import android.app.Activity
import android.graphics.Typeface
import android.os.Bundle
import android.os.Debug
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **التشخيص**: القياسات في مكان واحد بعيد عن شاشة الشغل.
 *
 * الرقم اللي بيهم مينا هو **PSS** (اللي النظام بيحسبه للتطبيق كله، وهو اللي بيعدّي على حد
 * الذاكرة) — مش `Runtime.totalMemory` اللي هو سقف الـheap المحجوز، ومش حجم ملف القاعدة اللي
 * هو قرص مش رام. الشاشة بتقول كل واحد باسمه عشان محدش يقرا رقم في مكان تاني.
 */
class DiagnosticsActivity : ChildActivity() {

    private lateinit var col: LinearLayout
    private lateinit var db: BackupStore

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        db = AndroidDb.get(this)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this)
        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 16, 24, 96)
        }
        scroll.addView(col)
        root.addView(scroll)
        setContentView(root)
        render()
    }

    private fun render() {
        col.removeAllViews()
        col.addView(title("التشخيص"))
        col.addView(small("الأرقام دي للقياس بس. اللي بيحكم على الذاكرة هو PSS، وبيبقى له معنى على تليفون حقيقي — هنا في بيئة الاختبار بيطلع صفر."))

        val am = getSystemService(android.content.Context.ACTIVITY_SERVICE) as android.app.ActivityManager
        val mem = Debug.MemoryInfo()
        Debug.getMemoryInfo(mem)
        val pssMb = mem.totalPss / 1024.0
        val rt = Runtime.getRuntime()
        val heapUsed = (rt.totalMemory() - rt.freeMemory()) / (1024.0 * 1024.0)
        val heapMax = rt.maxMemory() / (1024.0 * 1024.0)
        val nativeMb = Debug.getNativeHeapAllocatedSize() / (1024.0 * 1024.0)
        val dbMb = db.dbBytes() / (1024.0 * 1024.0)
        val sysMem = android.app.ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }

        col.addView(card("الذاكرة", listOf(
            "PSS (اللي النظام بيحسبه للتطبيق)" to mb(pssMb),
            "Java heap مستخدم" to mb(heapUsed),
            "Java heap سقف" to mb(heapMax),
            "Native heap" to mb(nativeMb),
            "رام الجهاز الكلي" to mb(sysMem.totalMem / 1024.0 / 1024.0),
            "رام الجهاز المتاح" to mb(sysMem.availMem / 1024.0 / 1024.0),
        )))
        col.addView(card("البيانات", listOf(
            "فواتير" to db.countInvoices().toString(),
            "أصناف" to db.countItems().toString(),
            "عملاء" to db.countParties("customer").toString(),
            "موردين" to db.countParties("supplier").toString(),
            "حجم القاعدة (قرص مش رام)" to mb(dbMb),
            "مطابقة الملف" to (db.importCheckLine() ?: "—"),
        )))

        val again = Button(this).apply { text = "اقيس تاني" }
        again.setOnClickListener { render() }
        col.addView(again)
    }

    /** الرقم معزول LTR جوه نص عربي، وإلا بيتقلب أو بيلزق في الوحدة. */
    private fun mb(v: Double): String =
        "\u2066" + String.format(java.util.Locale.US, "%.1f", v) + "\u2069 ميجا"

    private fun card(name: String, rows: List<Pair<String, String>>): LinearLayout {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Tokens.plate(this@DiagnosticsActivity, Tokens.cream1, Tokens.border)
            setPadding(20, 16, 20, 24)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { setMargins(0, 12, 0, 4) }
        }
        box.addView(title(name))
        for ((k, v) in rows) {
            box.addView(
                TextView(this).apply {
                    text = "$k:  $v"
                    textSize = Tokens.body
                    setTextColor(Tokens.textPrimary)
                    setPadding(0, 4, 0, 4)
                }
            )
        }
        return box
    }

    private fun title(t: String): TextView = TextView(this).apply {
        text = t
        textSize = Tokens.title
        setTypeface(Fonts.weight(this@DiagnosticsActivity, Fonts.BLACK))
        setPadding(0, 12, 0, 6)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t
        textSize = Tokens.small
        setTextColor(Tokens.textMuted)
        setPadding(0, 6, 0, 6)
    }
}
