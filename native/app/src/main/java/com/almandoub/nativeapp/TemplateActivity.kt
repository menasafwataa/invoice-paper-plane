package com.almandoub.nativeapp

import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **قالب الفاتورة**: ترتيب السطور، اللي يظهر واللي يتخبى، حجم الخط، المحاذاة، العنوان واللوجو.
 *
 * كل حاجة هنا بتتحفظ على الجهاز، وبتنطبق على الفاتورة والسند والكشف (A4 والحراري والمشاركة)
 * من نفس المصدر — الورقة اللي بيشوفها المستخدم بتتغيّر أول ما يلمس أي زر.
 */
class TemplateActivity : ChildActivity() {

    private lateinit var col: LinearLayout
    private lateinit var address: android.widget.EditText
    private var logoPending = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **بوابة الدور على الشاشة نفسها** (٢ يناير ٢٠٢٧): مش على الزرار — فأي Intent من أي
        // مكان بيتقفل، مش بس اللي من القايمة.
        if (StoreInfo.blocked(this, "settings", "القوالب")) return
        try {
            buildUi()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun buildUi() {
        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 16, 24, 96)
        }
        setContentView(ScrollView(this).apply { addView(col) })
        render()
    }

    private fun render() {
        col.removeAllViews()
        val t = PaperSettings.template(this)

        col.addView(title("قالب الفاتورة"))
        col.addView(small("الترتيب من فوق لتحت هو ترتيب الورقة. اللي مقفول ما بيتطبعش. الافتراضي هو نفس الورقة الحالية بالحرف."))

        // ——— السطور: ترتيب + إظهار/إخفاء ———
        for ((index, key) in t.order.withIndex()) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                setPadding(0, 6, 0, 6)
            }
            val shown = t.shows(key)
            val name = TextView(this).apply {
                text = (if (shown) "✓ " else "× ") + PaperTemplate.label(key)
                textSize = Tokens.body
                setTextColor(if (shown) Tokens.textPrimary else Tokens.textMuted)
                setTypeface(typeface, if (shown) Typeface.BOLD else Typeface.NORMAL)
            }
            name.setOnClickListener {
                PaperSettings.saveTemplate(this, PaperSettings.template(this).withToggle(key))
                render()
            }
            row.addView(name, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(Tokens.action(this, "").apply {
                text = ""
                // **أيقونة صورة** مش حرف ▲ — نفس سبب أيقونات الرئيسية.
                setCompoundDrawablesWithIntrinsicBounds(R.drawable.ic_up, 0, 0, 0)
                compoundDrawableTintList = android.content.res.ColorStateList.valueOf(Tokens.textPrimary)
                isEnabled = index > 0
                setOnClickListener {
                    PaperSettings.saveTemplate(this@TemplateActivity, PaperSettings.template(this@TemplateActivity).moved(key, -1))
                    render()
                }
            }, LinearLayout.LayoutParams(dp(46), LinearLayout.LayoutParams.WRAP_CONTENT))
            row.addView(Tokens.action(this, "").apply {
                text = ""
                setCompoundDrawablesWithIntrinsicBounds(R.drawable.ic_down, 0, 0, 0)
                compoundDrawableTintList = android.content.res.ColorStateList.valueOf(Tokens.textPrimary)
                isEnabled = index < t.order.size - 1
                setOnClickListener {
                    PaperSettings.saveTemplate(this@TemplateActivity, PaperSettings.template(this@TemplateActivity).moved(key, 1))
                    render()
                }
            }, LinearLayout.LayoutParams(dp(46), LinearLayout.LayoutParams.WRAP_CONTENT))
            col.addView(row)
        }

        // ——— كود الصنف جوّه البنود ———
        val codeRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val codeOn = t.shows(PaperTemplate.ITEM_CODE)
        codeRow.addView(TextView(this).apply {
            text = (if (codeOn) "✓ " else "× ") + PaperTemplate.label(PaperTemplate.ITEM_CODE)
            textSize = Tokens.body
            setTextColor(if (codeOn) Tokens.textPrimary else Tokens.textMuted)
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        codeRow.addView(Tokens.action(this, "").apply {
            text = if (codeOn) "اخفيه" else "اظهره"
            setOnClickListener {
                PaperSettings.saveTemplate(this@TemplateActivity, PaperSettings.template(this@TemplateActivity).withToggle(PaperTemplate.ITEM_CODE))
                render()
            }
        })
        col.addView(codeRow)

        // ——— حجم الخط ———
        col.addView(title("حجم الخط"))
        val fontRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (f in PaperFont.entries) {
            fontRow.addView(Tokens.action(this, f.label, primary = t.font == f).apply {
                setOnClickListener {
                    PaperSettings.saveTemplate(this@TemplateActivity, PaperSettings.template(this@TemplateActivity).withFont(f))
                    render()
                }
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }
        col.addView(fontRow)

        // ——— المحاذاة ———
        col.addView(title("المحاذاة"))
        val alignRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (a in PaperAlign.entries) {
            alignRow.addView(Tokens.action(this, a.label, primary = t.align == a).apply {
                setOnClickListener {
                    PaperSettings.saveTemplate(this@TemplateActivity, PaperSettings.template(this@TemplateActivity).withAlign(a))
                    render()
                }
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }
        col.addView(alignRow)

        // ——— العنوان واللوجو ———
        col.addView(title("المحل"))
        col.addView(small("العنوان بيتطبع تحت اسم المحل (لو «العنوان والتليفون» مفتوح)."))
        address = Tokens.field(this).apply {
            hint = "عنوان المحل"
            textSize = 15f
            setText(PaperSettings.address(this@TemplateActivity))
        }
        col.addView(address)
        col.addView(Tokens.action(this, "احفظ العنوان").apply {
            setOnClickListener {
                PaperSettings.setAddress(this@TemplateActivity, address.text.toString())
                toast("اتحفظ العنوان")
                render()
            }
        })

        val hasLogo = PaperSettings.logoPath(this) != null
        col.addView(small(if (hasLogo) "اللوجو محفوظ على الجهاز." else "مفيش لوجو — اختار صورة من الموبايل."))
        col.addView(Tokens.action(this, if (hasLogo) "غيّر اللوجو" else "اختر لوجو").apply {
            setOnClickListener { pickLogo() }
        })
        if (hasLogo) {
            col.addView(Tokens.action(this, "شيل اللوجو").apply {
                setOnClickListener {
                    PaperSettings.setLogo(this@TemplateActivity, null)
                    PaperSettings.saveTemplate(this@TemplateActivity, PaperSettings.template(this@TemplateActivity).copy(hidden = PaperSettings.template(this@TemplateActivity).hidden + PaperTemplate.LOGO))
                    render()
                }
            })
        }

        col.addView(title("الافتراضي"))
        col.addView(small("يرجّع كل حاجة زي الأول: نفس سطور ورق المستخدم النهاردة، من غير لوجو ولا توقيع ولا QR."))
        col.addView(Tokens.action(this, "رجّع القالب الافتراضي").apply {
            setOnClickListener {
                Tokens.dialog(this@TemplateActivity)
                    .setMessage("هيرجع ترتيب السطور والإظهار وحجم الخط والمحاذاة للافتراضي. اللوجو والعنوان ما بيتغيّروش.")
                    .setNegativeButton("رجوع", null)
                    .setPositiveButton("رجّع") { _, _ ->
                        PaperSettings.saveTemplate(this@TemplateActivity, PaperTemplate.DEFAULT)
                        render()
                    }
                    .show()
            }
        })
    }

    private fun pickLogo() {
        val intent = Intent(Intent.ACTION_GET_CONTENT).apply { type = "image/*" }
        try {
            logoPending = true
            startActivityForResult(Intent.createChooser(intent, "اختار صورة اللوجو"), REQ_LOGO)
        } catch (e: Throwable) {
            toast("مفيش تطبيق صور على الجهاز")
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_LOGO || !logoPending) return
        logoPending = false
        val uri = data?.data ?: return
        val path = PaperSettings.importLogo(this, uri)
        if (path == null) {
            toast("مش قادر أقرا الصورة")
            return
        }
        PaperSettings.setLogo(this, path)
        // **اللوجو بيظهر أول ما يتختار** — مش محتاج المستخدم يفتح المفتاح كمان.
        PaperSettings.saveTemplate(this, PaperSettings.template(this).withVisible(PaperTemplate.LOGO))
        toast("اللوجو اتحفظ وهيتطبع")
        render()
    }

    private fun toast(text: String) {
        android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_SHORT).show()
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun title(t: String): TextView = TextView(this).apply {
        text = t; textSize = Tokens.title; setTypeface(typeface, Typeface.BOLD); setPadding(0, 20, 0, 8)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t; textSize = Tokens.small; setTextColor(Tokens.textMuted); setPadding(0, 4, 0, 8)
    }

    companion object {
        private const val REQ_LOGO = 4711
    }
}
