package com.almandoub.nativeapp

import android.graphics.Typeface
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import com.almandoub.nativeapp.printing.PrintAction
import com.almandoub.nativeapp.printing.PrinterStore
import com.almandoub.nativeapp.printing.Receipts
import com.almandoub.nativeapp.printing.SheetAction
import java.time.Instant

/**
 * **شاشة أي تقرير**: بتفتح بالفترة اللي جاية من شاشة التقارير، وبتقرا تقريرها من `Reports`
 * (نفس الرقم اللي على الشاشة هو اللي على الورق)، وبتطبع A4 أو حراري ٨٠ مم، وبتشارك PDF.
 *
 * **الطباعة بتمشي في نفس مسار باقي البرنامج**: A4 عن طريق `SheetAction` (شاشة الموبايل أو طابعة
 * الورق المسجّلة في البروفايل)، والحراري عن طريق `PrintAction` على طابعة المندوب — مش شاشة طباعة
 * أندرويد على الطول. والمشاركة عن طريق `PdfShare` زي الفاتورة والكشف بالحرف.
 *
 * الشاشة بتظهر فورًا وبعدين الصفوف بتيجي من الخلفية — مفيش شاشة تحميل ولا «بيتم التحميل…».
 */
class ReportScreenActivity : ChildActivity() {

    private lateinit var col: LinearLayout
    private lateinit var head: LinearLayout
    private val actions = ArrayList<View>()
    private var sheet: Reports.Sheet? = null
    private var kind: Reports.Kind = Reports.Kind.PROFIT
    /** التصريح المدفوع للتقرير الحالي (أرباح أو أعمار ديون) — بيطلع من البوابة فوق. */
    private var paidGrant: PaidEntitlement? = null
    private var from: String = ""
    private var to: String = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        kind = try {
            Reports.Kind.valueOf(intent.getStringExtra("kind") ?: Reports.Kind.PROFIT.name)
        } catch (e: Throwable) {
            Reports.Kind.PROFIT
        }
        from = intent.getStringExtra("from") ?: "2000-01-01"
        to = intent.getStringExtra("to") ?: "2100-01-01"
        // **البوابة قبل أي قراءة**: تقرير الأرباح مدفوع ومحتاج صلاحية «الأرباح»، وباقي التقارير
        // محتاجة صلاحية «التقارير». الشاشة بتقفل وترجع لو ممنوع — مفيش رقم أرباح بيتعرض لحد.
        // **تقرير المبيعات والأرباح بقى مجاني** (قرار مينا ٢ يناير ٢٠٢٧) — البوابة عليه اتشالت.
        // اللي لسه مدفوع جوه الشاشة: أعمار الديون (والباقي بيتقفل من قايمة التقارير قبل الفتح).
        val gate = when (kind) {
            Reports.Kind.AGING -> PaidFeature.AGING
            else -> null
        }
        if (gate != null) {
            // **الشاشة تقفل بعد ما السبب يتقري، مش معاه** (٢ يناير ٢٠٢٧): `finish()` كان بيتنادى
            // في نفس اللحظة اللي البوابة بتعرض فيها الرسالة، فالنافذة تختفي والشاشة ترجع — يعني
            // «الزرار ميت» من غير أي تفسير للمستخدم.
            paidGrant = PaidGate.grant(this, gate) { finish() }
            if (paidGrant == null) return
        }
        if (gate == null && !StoreInfo.can(this, "reports")) {
            Tokens.dialog(this)
                .setTitle("مقفولة لدورك")
                .setMessage("التقارير مقفولة لدورك — صاحب الحساب اللي يفتحها من الفريق والصلاحيات.")
                .setNegativeButton("تمام", null)
                .show()
            finish()
            return
        }
        // **`party_balances`** (عيب ٢٥): «العملاء اللي عليهم فلوس» و«أعمار الديون» أرقام أرصدة —
        // مفتاح الأرصدة، مش مفتاح التقارير. البوابة هنا كمان عشان الفتح المباشر ما يتلفّهاش.
        if ((kind == Reports.Kind.DEBTORS || kind == Reports.Kind.AGING) && !StoreInfo.can(this, "party_balances")) {
            Tokens.dialog(this)
                .setTitle("مقفولة لدورك")
                .setMessage("أرصدة العملاء مقفولة لدورك — صاحب الحساب اللي يفتحها من الفريق والصلاحيات.")
                .setNegativeButton("تمام", null)
                .show()
            finish()
            return
        }
        // **`profits`**: التقرير مجاني، بس «صافي الربح» بيتقفل بمفتاح الأرباح — مش بـ`reports`.
        if (kind == Reports.Kind.PROFIT && !StoreInfo.can(this, "profits")) {
            Tokens.dialog(this)
                .setTitle("مقفولة لدورك")
                .setMessage("الأرباح مقفولة لدورك — صاحب الحساب اللي يفتحها من الفريق والصلاحيات.")
                .setNegativeButton("تمام", null)
                .show()
            finish()
            return
        }
        try {
            buildUi()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(12), dp(8), dp(12), 0)
        }
        // **تلات أزرار**: مشاركة PDF · طباعة A4 · حراري ٨٠ مم. كلهم مقفولين لحد ما التقرير يجهز —
        // دوسة على زرار قبل ما الأرقام تتحمّل كانت بترجع من غير أي حاجة (دوسة ميتة).
        val share = Tokens.action(this, "مشاركة PDF").apply { setOnClickListener { sharePdf() } }
        val a4 = Tokens.action(this, "طباعة A4").apply { setOnClickListener { printSheet() } }
        val thermal = Tokens.action(this, "حراري ٨٠ مم").apply { setOnClickListener { printThermal() } }
        for (button in listOf(share, a4, thermal)) {
            bar.addView(button, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            actions.add(button)
        }
        setActionsEnabled(false)
        root.addView(bar)

        head = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(10), dp(16), 0)
        }
        root.addView(head)

        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(4), dp(16), dp(40))
        }
        val scroll = ScrollView(this)
        scroll.addView(col)
        scroll.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        root.addView(scroll)
        setContentView(root)

        head.addView(TextView(this).apply {
            text = kind.title
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(6), 0, dp(4))
        })
        head.addView(TextView(this).apply {
            text = "الفترة: " + Period.custom(from, to).label
            textSize = 13f
            setTextColor(Tokens.textMuted)
        })
        load()
    }

    private fun load() {
        col.removeAllViews()
        Thread {
            val s = try {
                val db = AndroidDb.get(this)
                val today = dateText(Instant.now().toString())
                val day = try { cairoDay(Instant.now().toString()) } catch (e: Throwable) { "" }
                // **التقريرين المدفوعين بيتحسبوا بالتصريح بس** — والتصريح اتصدر من البوابة فوق.
                when (kind) {
                    // **تقرير الأرباح مجاني** (قرار مينا ٢ يناير ٢٠٢٧): مفيش تصريح مطلوب.
                    Reports.Kind.PROFIT -> Reports.profit(db, from, to)
                    Reports.Kind.AGING -> {
                        val grant = paidGrant
                            ?: throw IllegalStateException("أعمار الديون محتاجة تفعيل.")
                        Reports.aging(db, from, to, day.ifBlank { today }, grant = grant)
                    }
                    else -> Reports.sheet(db, kind, from, to, day.ifBlank { today })
                }
            } catch (e: Throwable) {
                runOnUiThread {
                    col.removeAllViews()
                    col.addView(TextView(this).apply {
                        text = "مش قادر يقرا التقرير: ${e.message}"
                        textSize = 14f
                        setTextColor(Tokens.negative)
                        setPadding(0, dp(8), 0, dp(8))
                    })
                }
                return@Thread
            }
            // **تحذير البنود**: الأرقام دي محسوبة من بنود المستندات، وفيه فواتير شراء بنودها
            // أقل من إجماليها (بيانات قديمة) — فالأرقام ممكن تكون أقل من الحقيقة. بيتحسب في
            // الخلفية مع التقرير نفسه، وبيختفي خالص لو مفيش حركة في الفترة.
            // **كل سبب بيتحسب لوحده** (١ يناير ٢٠٢٧): قبل كده التحذير كله كان مربوط بعدد فواتير
            // الشراء «بنودها أقل من إجماليها»، فبنود المبيعات بتكلفة صفر (ربح ١٠٠٪ وهمي) كانت
            // بتعدي من غير أي تنبيه على قاعدة نضيفة. الأرقام نفسها ما اتغيّرتش — التحذير بس.
            // **مفيش نداء تاني للتقرير** (١ يناير ٢٠٢٧): `Reports.profit` بيرجّع عدد البنود من غير
            // تكلفة مع نتيجته نفسها (`Sheet.uncostedLines`). النداء التاني كان بيعيد تقرير الأرباح
            // كله (١٢٠–١٢٨ مللي على ٣٠٠ ألف بند على الكمبيوتر يبقى ~ثانية على تليفون) عشان رقم واحد.
            val warn = try {
                val db2 = AndroidDb.get(this)
                val fewer = db2.purchasesWithFewerLinesThanTotal()
                val uncosted = if (s.kind == Reports.Kind.PROFIT) s.uncostedLines else 0
                ProfitWarning.text(profit = s.kind == Reports.Kind.PROFIT, fewer = fewer, uncosted = uncosted)
            } catch (e: Throwable) {
                ""
            }
            runOnUiThread { paint(s, warn) }
        }.start()
    }

    private fun paint(s: Reports.Sheet, warn: String = "") {
        sheet = s
        setActionsEnabled(true)
        col.removeAllViews()

        // **الملخص**: كل سطر اسمه ورقمه، وصافي الربح هو الصوت الأعلى.
        val card = Tokens.card(this)
        for (line in s.summary) {
            card.addView(row(line))
        }
        if (s.summary.isNotEmpty()) col.addView(card)
        // **التحذير تحت الفترة وفوق الجدول** — وبس لو فيه بيانات في الفترة.
        val hasData = s.summary.isNotEmpty() || s.blocks.any { it.rows.isNotEmpty() }
        if (warn.isNotBlank() && hasData) {
            col.addView(TextView(this).apply {
                text = warn
                textSize = 12f
                setTextColor(Tokens.textMuted)
                setPadding(0, dp(4), 0, dp(8))
            })
        }

        if (s.summary.isEmpty() && s.blocks.all { it.rows.isEmpty() }) {
            col.addView(TextView(this).apply {
                text = if (s.note.isNotBlank()) s.note else "مفيش حركة في الفترة دي."
                textSize = 14f
                setTextColor(Tokens.textMuted)
                setPadding(0, dp(10), 0, dp(10))
            })
        }

        for (block in s.blocks) {
            if (block.rows.isEmpty()) continue
            col.addView(TextView(this).apply {
                text = block.title + " · " + block.rows.size
                textSize = 17f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Tokens.textPrimary)
                setPadding(0, dp(14), 0, dp(6))
            })
            for (r in block.rows) {
                col.addView(TextView(this).apply {
                    text = r.joinToString(" · ")
                    textSize = 14f
                    setTextColor(Tokens.textBody)
                    setPadding(0, dp(6), 0, dp(6))
                })
            }
            if (!block.note.isNullOrBlank()) col.addView(small(block.note!!))
        }

        if (s.note.isNotBlank() && s.summary.isNotEmpty()) col.addView(small(s.note))
    }

    private fun row(line: Reports.Line): View {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, dp(4), 0, dp(4))
        }
        val label = TextView(this).apply {
            text = line.label
            textSize = if (line.strong) 16f else 14f
            setTextColor(if (line.strong) Tokens.textPrimary else Tokens.textMuted)
            if (line.strong) setTypeface(typeface, Typeface.BOLD)
        }
        val value = TextView(this).apply {
            text = line.value
            textSize = if (line.strong) 18f else 15f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(
                when (line.tone) {
                    Reports.Tone.GOOD -> Tokens.positive
                    Reports.Tone.BAD -> Tokens.negative
                    else -> Tokens.textPrimary
                },
            )
            gravity = android.view.Gravity.END
        }
        box.addView(label, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        box.addView(value)
        return box
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 12f
        setTextColor(Tokens.textMuted)
        setPadding(0, dp(8), 0, dp(4))
    }

    /** الزراير بتتفتح بس لما التقرير يبقى جاهز — مفيش دوسة بترجع من غير حاجة. */
    private fun setActionsEnabled(on: Boolean) {
        for (view in actions) {
            view.isEnabled = on
            view.alpha = if (on) 1f else 0.5f
        }
    }

    /** التقرير الجاهز، أو تنبيه إنه لسه بيجهز (لو اتضغط قبل ما يخلص). */
    private fun currentSheet(): Reports.Sheet? {
        val ready = sheet
        if (ready == null) Toast.makeText(this, "التقرير لسه بيجهز…", Toast.LENGTH_SHORT).show()
        return ready
    }

    /** **مشاركة PDF**: نفس ورقة A4 كملف يتبعت على واتساب أو بريد — من نفس مسار الفاتورة. */
    private fun sharePdf() {
        val s = currentSheet() ?: return
        PdfShare.share(this, Reports.html(s, StoreInfo.name(this), thermal = false), s.title, "مشاركة التقرير")
    }

    /**
     * **طباعة A4**: عن طريق `SheetAction` — شاشة الموبايل أو طابعة الورق المسجّلة في بروفايل
     * الطباعة. قبل كده كانت بتروح على `PrintManager` على الطول، فطابعة البروفايل كانت بتتخطى.
     */
    private fun printSheet() {
        val s = currentSheet() ?: return
        SheetAction.print(this, Reports.html(s, StoreInfo.name(this), thermal = false), "report-" + s.kind.name.lowercase())
    }

    /**
     * **حراري ٨٠ مم**: على طابعة المندوب مباشرة (`PrintAction`) — نفس سطور الشاشة، بدل ما الورقة
     * الحراري كانت بتروح لشاشة طباعة أندرويد وتطلع على A4.
     */
    private fun printThermal() {
        val s = currentSheet() ?: return
        val config = PrinterStore.config(this)
        PrintAction.print(this, Receipts.report(s, StoreInfo.name(this), StoreInfo.phone(this), config.logo))
    }
}
