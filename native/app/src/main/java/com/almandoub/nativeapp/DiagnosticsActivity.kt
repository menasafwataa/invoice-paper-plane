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
    private var lastSpeed: String? = null
    private var lastRecompute: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **بوابة الدور على الشاشة نفسها** (٢ يناير ٢٠٢٧): مش على الزرار — فأي Intent من أي
        // مكان بيتقفل، مش بس اللي من القايمة.
        if (StoreInfo.blocked(this, "audit", "التشخيص")) return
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
        col.addView(small("الأرقام دي من جهازك. آخر قياس تحت."))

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

        // **قياس السرعة**: على نسخة من قاعدته، بنفس الشغل اللي الشاشات بتعمله.
        val speedCard = card("السرعة على بياناتك", listOf(
            "آخر قياس" to (lastSpeed ?: "لسه ما اتقاسش — دوس «قِس السرعة»"),
        ))
        speedCard.addView(Tokens.action(this, "قِس السرعة دلوقتي", primary = true).apply {
            setOnClickListener {
                val started = System.currentTimeMillis()
                val readings = SpeedHarness.measure(this@DiagnosticsActivity)
                val seconds = (System.currentTimeMillis() - started) / 1000.0
                lastSpeed = readings.joinToString("\n") { r ->
                    if (r.ms == 0L) r.label + ": " + r.note
                    else r.label + ": " + r.ms + " مللي" + (if (r.note.isBlank()) "" else " · " + r.note)
                } + "\n(القياس كله " + String.format(java.util.Locale.US, "%.1f", seconds) + " ثانية)"
                render()
            }
        })
        col.addView(speedCard)

        // **صفر مش «مش معروف»**: اللي بيتقراش بصفر على الجهاز ده بيتكتب «مش متاح»، ما يتعرضش
        // كأنه رقم حقيقي. وNative heap بيتشال لو هو نفس رقم Java heap (قراءة واحدة مكررة).
        val memoryRows = ArrayList<Pair<String, String>>()
        if (pssMb > 0.0) memoryRows.add("ذاكرة التطبيق (PSS)" to mb(pssMb)) else memoryRows.add("ذاكرة التطبيق (PSS)" to "مش متاح على الجهاز ده")
        memoryRows.add("ذاكرة Java المستخدمة" to mb(heapUsed))
        memoryRows.add("سقف ذاكرة Java" to mb(heapMax))
        if (nativeMb > 0.0 && Math.abs(nativeMb - heapUsed) > 0.05) memoryRows.add("ذاكرة Native" to mb(nativeMb))
        if (sysMem.totalMem > 0) memoryRows.add("رام الجهاز الكلي" to mb(sysMem.totalMem / 1024.0 / 1024.0)) else memoryRows.add("رام الجهاز الكلي" to "مش متاح على الجهاز ده")
        if (sysMem.availMem > 0) memoryRows.add("رام الجهاز المتاح" to mb(sysMem.availMem / 1024.0 / 1024.0)) else memoryRows.add("رام الجهاز المتاح" to "مش متاح على الجهاز ده")
        col.addView(card("الذاكرة", memoryRows))
        col.addView(card("البيانات", listOf(
            // **إجمالي القاعدة** — التشخيص بيقول اللي في الملف، مش اللي المستخدم شايفه.
            "فواتير" to db.countAllInvoicesRaw().toString(),
            "أصناف" to db.countItems().toString(),
            "عملاء" to db.countParties("customer").toString(),
            "موردين" to db.countParties("supplier").toString(),
            "حجم القاعدة (قرص مش رام)" to mb(dbMb),
            "مطابقة الملف" to (db.importCheckLine() ?: "—"),
        )))

        // **أرصدة مش متطابقة**: الرقم المخزّن القديم (`products.qty`) مقابل الرقم الحقيقي اللي
        // الشاشات بتقراه (`qty_on_hand`). بنعرضهم ومش بنصلح حاجة تلقائيًا — مينا يشوف الرقمين الأول.
        val gapRows = ArrayList<Pair<String, String>>()
        val gapTotal = db.stockMismatchCount()
        val gaps = db.stockMismatches(20)
        gapRows.add("أصناف رقمها المخزّن مش مساوي لرصيدها" to gapTotal.toString())
        if (gapTotal == 0) {
            gapRows.add("الحالة" to "الرقمين متطابقين في كل الأصناف")
        } else {
            for (g in gaps) {
                val last = if (g.lastMoveAt.isNullOrBlank()) "" else (" · آخر حركة: " + g.lastMoveAt + " " + (g.lastMoveLabel ?: ""))
                val explained = if (g.explained) "متفسّر بمستندات البرنامج" else "مش متفسّر — فيه مصدر كتابة تاني"
                gapRows.add(
                    g.name to ("مخزّن " + Tokens.money(g.stored) + " · حقيقي " + Tokens.money(g.onHand) +
                        " · الفرق " + Tokens.money(g.diff) + " · " + explained + last),
                )
            }
            if (gapTotal > gaps.size) gapRows.add("معروض" to ("أول " + gaps.size + " من " + gapTotal))
            gapRows.add("ملاحظة" to "مفيش تصليح تلقائي — الفرق يبان عشان يتشاف ويتصلح بجرد")
        }
        col.addView(card("أرصدة مش متطابقة", gapRows))

        // **الطريق الكامل**: بيعيد حساب القاعدة كلها من المستندات. الحفظ بقى يحسب اللي اتغيّر بس،
        // والزرار ده هو اللي بيثبت إن الأرقام صح لما يبقى فيه شك.
        val fullCard = card("إعادة الحساب الكامل", listOf(
            "آخر إعادة حساب" to (lastRecompute ?: "لسه ما اتعملتش من هنا"),
        ))
        fullCard.addView(Tokens.action(this, "أعد حساب القاعدة كلها", primary = true).apply {
            setOnClickListener {
                // **دفعات مش مرة واحدة**: الحساب الكامل على مليون مستند كان بيقفل الشاشة
                // وبعدها بيخلص الرام. دلوقتي بره خيط الواجهة، بشريط تقدّم، طرف ورا طرف.
                val progress = android.app.ProgressDialog.show(this@DiagnosticsActivity, "", "بيعيد الحساب…", true, false)
                progress.isIndeterminate = false
                progress.max = 100
                val t0 = System.currentTimeMillis()
                Thread {
                    var ok = true
                    try {
                        db.recomputeAllChunked { done, total ->
                            if (total > 0) {
                                val pct = (done.toLong() * 100 / total).toInt().coerceIn(0, 100)
                                runOnUiThread {
                                    try { progress.progress = pct } catch (ignored: Throwable) {}
                                }
                            }
                        }
                    } catch (e: Throwable) {
                        ok = false
                    }
                    val ms = System.currentTimeMillis() - t0
                    runOnUiThread {
                        try { progress.dismiss() } catch (ignored: Throwable) {}
                        lastRecompute = if (ok) "خلصت في " + ms + " مللي" else "فشلت — شوف الرسالة"
                        render()
                    }
                }.start()
            }
        })
        col.addView(fullCard)

        // **سجل الأخطاء** (#143): آخر ٢٠ خطأ على الجهاز، وزرار نسخ ياخد النص كله مع بعض —
        // عشان لما حد يقول «البرنامج عمل حاجة غريبة» يبقى في أثر بدل التخمين.
        val errors = CrashLog.read(this)
        val errBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Tokens.plate(this@DiagnosticsActivity, Tokens.cream1, Tokens.border)
            setPadding(20, 16, 20, 20)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { setMargins(0, 12, 0, 4) }
        }
        errBox.addView(title("سجل الأخطاء (آخر ٢٠)"))
        if (errors.isEmpty()) {
            errBox.addView(small("مفيش أخطاء مسجّلة."))
        } else {
            for (r in errors) {
                errBox.addView(
                    TextView(this).apply {
                        text = CrashLog.stamp(r.optLong("at")) + " · " + r.optString("message")
                        textSize = Tokens.small
                        setTextColor(Tokens.textPrimary)
                        setPadding(0, 6, 0, 6)
                        maxLines = 4
                    }
                )
            }
            errBox.addView(Tokens.action(this, "انسخ السجل").apply {
                setOnClickListener {
                    val cm = getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                    cm.setPrimaryClip(android.content.ClipData.newPlainText("سجل الأخطاء", CrashLog.text(this@DiagnosticsActivity)))
                    android.widget.Toast.makeText(this@DiagnosticsActivity, "اتنسخ", android.widget.Toast.LENGTH_SHORT).show()
                }
            })
            errBox.addView(Tokens.action(this, "امسح السجل").apply {
                setOnClickListener {
                    CrashLog.clear(this@DiagnosticsActivity)
                    render()
                }
            })
        }
        col.addView(errBox)

        val again = Tokens.action(this, "اقيس تاني")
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
