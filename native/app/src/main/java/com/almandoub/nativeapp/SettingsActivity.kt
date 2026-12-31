package com.almandoub.nativeapp

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * الإعدادات: الدور (مالك/مدير/مشرف/مندوب) والنسخة المدفوعة.
 *
 * الصلاحيات محليّة في النسخة الـnative: ملف النسخة الاحتياطية **مش فيه** جداول الصلاحيات
 * (`_meta.unavailable` فيها role_permissions وuser_permissions)، فمفيش بيانات حقيقية تتسترجع.
 * الدور هنا بيمنع الشاشات الحسّاسة للمندوب، ولما يبقى فيه سيرفر للشركات هييجي منه.
 */
class SettingsActivity : ChildActivity() {

    private lateinit var db: BackupStore

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            db = AndroidDb.get(this)
            build()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun build() {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 24, 24, 40)
        }
        val scroll = ScrollView(this); scroll.addView(col)

        col.addView(title("الدور"))
        val roles = listOf("owner" to "مالك", "manager" to "مدير", "supervisor" to "مشرف", "rep" to "مندوب")
        val current = StoreInfo.role(this)
        for ((key, label) in roles) {
            val b = Button(this).apply {
                text = (if (current == key) "✓ " else "") + label +
                    (if (key == "rep") " — من غير شاشة الحسابات والتقارير" else "")
            }
            b.setOnClickListener {
                StoreInfo.setRole(this, key)
                build()
            }
            col.addView(b)
        }
        col.addView(small("الدور بيحدد الشاشات اللي تظهر. المالك والمدير بيشوفوا كل حاجة؛ المندوب بيشوف الفواتير والمخزون بس."))

        col.addView(title("النسخة"))
        val code = StoreInfo.activationCode(this)
        col.addView(row("النسخة المدفوعة", if (code.isNotEmpty()) "كود محفوظ على الجهاز" else "مش مفعّلة"))
        val codeField = android.widget.EditText(this).apply {
            hint = "كود التفعيل"
            textSize = 16f
            setText(code)
        }
        col.addView(codeField)
        val saveCode = Button(this).apply { text = "حفظ الكود" }
        saveCode.setOnClickListener {
            StoreInfo.setActivationCode(this, codeField.text.toString())
            build()
        }
        col.addView(saveCode)
        col.addView(
            small(
                "الكود بيتحفظ على الجهاز زي ما هو. التحقق من الكود نفسه (إنه صادر من صاحب البرنامج) " +
                    "لسه مش متبني — مش هقول إن النسخة متفعلة نهائي قبل ما يبقى فيه تحقق."
            )
        )

        col.addView(title("البيانات"))
        col.addView(row("فواتير", db.countInvoices().toString()))
        col.addView(row("أصناف", db.countItems().toString()))
        col.addView(row("عملاء", db.countParties("customer").toString()))
        col.addView(row("موردين", db.countParties("supplier").toString()))
        col.addView(small(db.importCheckLine() ?: "لسه ما استوردتش نسخة"))
        col.addView(small("حجم القاعدة: ${String.format(java.util.Locale.US, "%.1f", db.dbBytes() / 1024.0 / 1024.0)} ميجا"))

        setContentView(scroll)
    }

    private fun title(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 19f
        setTypeface(typeface, android.graphics.Typeface.BOLD)
        setPadding(0, 18, 0, 8)
    }

    private fun row(label: String, value: String): TextView = TextView(this).apply {
        text = "$label:  $value"
        textSize = 16f
        setTextColor(Color.parseColor("#111111"))
        setPadding(0, 5, 0, 5)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 13f
        setTextColor(Color.parseColor("#666666"))
        setPadding(0, 8, 0, 4)
    }
}
