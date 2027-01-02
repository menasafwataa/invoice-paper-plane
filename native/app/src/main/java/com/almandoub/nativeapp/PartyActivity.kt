package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.almandoub.nativeapp.printing.PrintAction
import com.almandoub.nativeapp.printing.PrinterStore
import com.almandoub.nativeapp.printing.Receipts
import com.almandoub.nativeapp.printing.SheetAction

/** كشف حساب طرف واحد: افتتاحي، حركات بالترتيب، ورصيد بعد كل حركة. */
class PartyActivity : ChildActivity() {

    /** الفترة المعروضة: من/إلى بصيغة ISO. `null` = الكل. */
    private var fromIso: String? = null
    private var toIso: String? = null

    private var firstResume = true

    /** الشاشة بتقرا من القاعدة كل مرة، فأي حفظ في شاشة تانية لازم يبان هنا لما نرجع. */
    override fun onResume() {
        super.onResume()
        if (firstResume) {
            firstResume = false
            return
        }
        try {
            recreate()
        } catch (ignored: Throwable) {
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        // **الفترة تفضل مع الشاشة**: `recreate()` بينشئ Activity جديدة، ومن غير الحفظ ده
        // كل اختيار تاريخ كان بيرجع للشهر الحالي و«الكل» ما بتعملش حاجة.
        outState.putString("period_from", fromIso)
        outState.putString("period_to", toIso)
        outState.putBoolean("period_chosen", periodChosen)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        savedInstanceState?.let { saved ->
            fromIso = saved.getString("period_from")
            toIso = saved.getString("period_to")
            periodChosen = saved.getBoolean("period_chosen", false)
        }
        val started = SystemClock.uptimeMillis()
        val id = intent.getStringExtra("id")
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 24, 24, 40)
        }
        val scroll = ScrollView(this); scroll.addView(col)
        // **الشاشة بترسم فاضية على طول**، والحساب بيتقري في الخلفية (١ يناير ٢٠٢٧).
        setContentView(scroll)

        // **افتراضيًا الشهر الحالي** — ده اللي المندوب بيسأل عنه أغلب الوقت.
        if (fromIso == null && toIso == null && !periodChosen) {
            val today = java.time.LocalDate.now(java.time.ZoneId.of("Africa/Cairo"))
            fromIso = today.withDayOfMonth(1).toString()
            toIso = today.toString()
        }
        // **كشف الحساب بره الـmain thread**: ١١٣ مللي أول فتحة على بيانات مينا (٥٠٢ سطر)،
        // وكانت بتتنفذ قبل ما الشاشة ترسم أصلًا.
        Thread {
            var err: String? = null
            val st = try {
                id?.let { AndroidDb.get(this).partyStatement(it, fromIso, toIso) }
            } catch (e: Throwable) {
                err = e.message
                null
            }
            runOnUiThread {
                if (st == null) {
                    col.addView(warn(if (err != null) "مش قادر يقرا الحساب: $err" else "الحساب مش موجود"))
                    return@runOnUiThread
                }
                fillStatement(col, st, started)
            }
        }.start()
    }

    /** كل اللي بيتبني من نتيجة الحساب — بيتنادى بعد ما الاستعلام يخلص في الخلفية. */
    private fun fillStatement(col: LinearLayout, st: BackupStore.Statement, started: Long) {

        col.addView(title(st.name))
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        actions.addView(Tokens.action(this, "").apply {
            text = "تعديل الطرف"
            setOnClickListener {
                startActivity(
                    android.content.Intent(this@PartyActivity, PartyEditActivity::class.java)
                        .putExtra("id", st.id).putExtra("kind", st.kind)
                )
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        actions.addView(Tokens.action(this, "").apply {
            text = "طباعة الكشف"
            setOnClickListener {
                val html = Paper.statementHtml(st, PaperSettings.ctx(this@PartyActivity, st.phone ?: ""), fromIso, toIso)
                val web = android.webkit.WebView(this@PartyActivity)
                web.settings.javaScriptEnabled = false
                web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
                web.webViewClient = object : android.webkit.WebViewClient() {
                    override fun onPageFinished(view: android.webkit.WebView, url: String) {
                        val pm = getSystemService(android.content.Context.PRINT_SERVICE) as android.print.PrintManager
                        pm.print("كشف ${st.name}", view.createPrintDocumentAdapter("statement"), null)
                    }
                }
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        actions.addView(Tokens.action(this, "").apply {
            text = "طباعة ESC/POS"
            setOnClickListener {
                // **على الطابعة الحرارية مباشرة** — نفس أرقام الشاشة، وبنفس الفترة المختارة.
                val config = PrinterStore.config(this@PartyActivity)
                PrintAction.print(
                    this@PartyActivity,
                    Receipts.statement(
                        st,
                        StoreInfo.name(this@PartyActivity),
                        StoreInfo.phone(this@PartyActivity),
                        from = fromIso,
                        to = toIso,
                        logo = config.logo,
                    ),
                )
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        actions.addView(Tokens.action(this, "").apply {
            text = "طباعة حرارية"
            setOnClickListener {
                val html = Paper.statementThermalHtml(
                    st, StoreInfo.name(this@PartyActivity), StoreInfo.phone(this@PartyActivity), fromIso, toIso,
                )
                val web = android.webkit.WebView(this@PartyActivity)
                web.settings.javaScriptEnabled = false
                web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
                web.webViewClient = object : android.webkit.WebViewClient() {
                    override fun onPageFinished(view: android.webkit.WebView, url: String) {
                        val pm = getSystemService(android.content.Context.PRINT_SERVICE) as android.print.PrintManager
                        pm.print("كشف ${st.name}", view.createPrintDocumentAdapter("statement-thermal"), null)
                    }
                }
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        actions.addView(Tokens.action(this, "").apply {
            text = "كشف A4"
            setOnClickListener {
                // **نفس الكشف** اللي بيطلع على الحرارية، بس على ورقة A4 (شاشة الموبايل أو طابعة مسجلة).
                SheetAction.print(
                    this@PartyActivity,
                    Paper.statementHtml(st, PaperSettings.ctx(this@PartyActivity, st.phone ?: ""), fromIso, toIso),
                    "statement-" + st.name,
                )
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        actions.addView(Tokens.action(this, "").apply {
            text = "سند جديد"
            setOnClickListener {
                startActivity(android.content.Intent(this@PartyActivity, VoucherActivity::class.java))
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        // **كشف PDF**: نفس كشف الورق (`Paper.statementHtml`) كملف يتبعت للعميل على واتساب.
        // زرار لوحده بعرض الشاشة — الصف فوقه مليان بأربعة أزرار، والخامس بيدوس غلط.
        col.addView(Tokens.action(this, "كشف PDF").apply {
            setOnClickListener {
                PdfShare.share(
                    this@PartyActivity,
                    // **نفس كشف «طباعة الكشف»**: القالب + الفترة المختارة، مش الشهر الحالي.
                    Paper.statementHtml(st, PaperSettings.ctx(this@PartyActivity, st.phone ?: ""), fromIso, toIso),
                    "كشف-" + st.name,
                    "مشاركة الكشف",
                )
            }
        })
        col.addView(actions)
        // **فترة من/إلى**: منتقيين للتاريخ + «الكل». الكشف بيبدأ برصيد سابق قبل «من».
        val period = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        period.addView(Tokens.action(this, "").apply {
            text = if (fromIso == null) "من: الكل" else "من: " + dateText(fromIso)
            setOnClickListener { pickDate(fromIso) { picked -> fromIso = picked; rebuild() } }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        period.addView(Tokens.action(this, "").apply {
            text = if (toIso == null) "إلى: الكل" else "إلى: " + dateText(toIso)
            setOnClickListener { pickDate(toIso) { picked -> toIso = picked; rebuild() } }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        period.addView(Tokens.action(this, "").apply {
            text = "الكل"
            setOnClickListener { fromIso = null; toIso = null; periodChosen = true; rebuild() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        col.addView(period)
        col.addView(line((if (st.kind == "supplier") "مورد" else "عميل") + (st.phone?.let { " · " + Tokens.ltr(PhoneNumbers.normalize(it)) } ?: "")))
        // **`party_balances`** (عيب ٢٥): الكشف ده كله أرصدة. قبل كده المفتاح كان بيخبّي الرقم في
        // القايمة وبيسيبه كامل هنا — دوسة على العميل وكل حاجة باينة.
        col.addView(row("رصيد سابق (قبل الفترة)", balanceText(money(st.opening))))
        // **نفس كلمات الورق والحراري** (قرار مينا: مستند واحد يتقرا بنفس الكلمات في أي مكان).
        col.addView(row("إجمالي مدين (الفترة)", balanceText(money(st.debit))))
        col.addView(row("إجمالي دائن (الفترة)", balanceText(money(st.credit))))
        col.addView(row("الصافي (الفترة)", balanceText(money(st.net))))
        col.addView(row("الرصيد الحالي", balanceText(money(st.closing))))
        if (!StoreInfo.can(this, "party_balances")) {
            col.addView(small("الأرصدة مقفولة لدورك — صاحب الحساب يفتحها من شاشة الصلاحيات."))
        } else {
            col.addView(small("الرصيد = الافتتاحي + أثر كل مستند + كل سند. مستندات: ${st.invoiceCount} · سندات: ${st.voucherCount}"))
        }

        col.addView(title("الحركات (${st.rows.size})"))
        if (st.rows.isEmpty()) col.addView(small("مفيش حركات على الحساب"))
        for (r in st.rows) {
            val label = if (r.isVoucher) "سند ${r.number}" else "${r.label} ${r.number}"
            // **مستند بتاريخ مستقبلي** (ob-97): التاريخ الغلط (سنة زيادة) بيقفز فوق كل الحركات
            // ويدخل الرصيد الحالي — فالسطر بيقول ده بنفسه بدل ما الرقم يبان غريب من غير سبب.
            val futureTag = if (isFutureDay(r.date)) " · بتاريخ مستقبلي" else ""
            val tv = TextView(this).apply {
                text = "${r.date} · $label · ${balanceText(money(r.effect))} · ${balanceText(money(r.running))}" + futureTag
                textSize = 15f
                setTextColor(Tokens.barBg)
                setPadding(0, 6, 0, 6)
            }
            // **السند بيفتح من الكشف**: يتعدّل أو يتشال من مكانه، زي الويب.
            if (r.isVoucher && r.voucherId != null) {
                tv.setOnClickListener {
                    startActivity(Intent(this@PartyActivity, VoucherActivity::class.java).putExtra("id", r.voucherId))
                }
            } else if (!r.isVoucher && r.invoiceId != null) {
                tv.setOnClickListener {
                    startActivity(Intent(this@PartyActivity, InvoiceActivity::class.java).putExtra("id", r.invoiceId))
                }
            }
            col.addView(tv)
        }
    }

    private var periodChosen = false

    private fun rebuild() {
        try { recreate() } catch (ignored: Throwable) {}
    }

    /** منتقي تاريخ بلون الثيم؛ بيرجّع `yyyy-MM-dd`. */
    private fun pickDate(current: String?, onPick: (String) -> Unit) {
        // **يوم القاهرة مش يوم الجهاز** (ob-111): جهاز مضبوط على UTC كان بيدي تاريخ امبارح
        // بين ١٢ و٢ بالليل.
        val base = try {
            java.time.LocalDate.parse(current ?: java.time.LocalDate.now(BackupStore.CAIRO).toString())
        } catch (e: Throwable) {
            java.time.LocalDate.now(BackupStore.CAIRO)
        }
        android.app.DatePickerDialog(
            Tokens.dialogContext(this),
            { _, y, m, d -> periodChosen = true; onPick(java.time.LocalDate.of(y, m + 1, d).toString()) },
            base.year, base.monthValue - 1, base.dayOfMonth,
        ).show()
    }

    private fun money(v: Double): String = Tokens.money(v)

    private fun title(t: String): TextView = TextView(this).apply {
        text = t; textSize = 20f; setTypeface(typeface, Typeface.BOLD); setPadding(0, 16, 0, 8)
    }

    private fun line(t: String): TextView = TextView(this).apply {
        text = t; textSize = 15f; setTextColor(Tokens.textSecondary); setPadding(0, 4, 0, 4)
    }

    /** تاريخ الحركة بعد النهاردة بأكتر من يوم؟ (نفس قاعدة تحذير شاشة الفاتورة). */
    private fun isFutureDay(date: String): Boolean = try {
        java.time.LocalDate.parse(date.take(10))
            .isAfter(java.time.LocalDate.now(java.time.ZoneId.of("Africa/Cairo")).plusDays(1))
    } catch (e: Throwable) {
        false
    }

    /** **`party_balances`**: أي رقم في الكشف ده رصيد — بيتقفل مع المفتاح، الشاشة تفضل تفتح. */
    private fun balanceText(value: String): String =
        if (StoreInfo.can(this, "party_balances")) value else "—"

    private fun row(label: String, value: String): TextView = TextView(this).apply {
        text = "$label:  $value"; textSize = 17f; setTextColor(Tokens.textPrimary); setPadding(0, 6, 0, 6)
    }

    private fun warn(t: String): TextView = TextView(this).apply {
        text = t; textSize = 15f; setTextColor(Tokens.negative); setPadding(0, 8, 0, 8)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t; textSize = 13f; setTextColor(Tokens.textMuted); setPadding(0, 8, 0, 4)
    }
}
