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
        // **حالة الترخيص**: بيتحقق من الكود المحفوظ بنفس البصمة اللي اتخزن معاه — التحديث ما
        // بيشيلش تفعيل مدفوع، والبصمة بتتغيّر بس لو الجهاز نفسه اتغيّر.
        val storedExpires = StoreInfo.licenseExpires(this)
        val today = cairoDay(java.time.Instant.now().toString())
        val status = when {
            code.isEmpty() -> "مش مفعّلة"
            storedExpires.isEmpty() -> "كود محفوظ على الجهاز — لسه ما اتحققش"
            storedExpires < today -> "انتهت في $storedExpires"
            else -> "مفعّلة لحد $storedExpires"
        }
        col.addView(row("النسخة المدفوعة", status))
        val codeField = android.widget.EditText(this).apply {
            hint = "كود التفعيل"
            textSize = 16f
            setText(code)
        }
        col.addView(codeField)
        val saveCode = Button(this).apply { text = "تفعيل الكود" }
        val codeResult = TextView(this).apply { textSize = 14f; setPadding(8, 8, 8, 8) }
        saveCode.setOnClickListener {
            val fp = StoreInfo.deviceFingerprint(this)
            when (val r = License.verify(codeField.text.toString(), fp, today)) {
                is License.Result.Ok -> {
                    // الترخيص بيتحفظ بالبصمة اللي اتوقّع عليها، مش ببصمة تتغيّر مع تحديث البرنامج
                    StoreInfo.saveLicense(this, r.license.code, r.license.expires, r.license.phone, r.license.device)
                    codeResult.text = "تم التفعيل لحد ${r.license.expires}."
                    codeResult.setTextColor(Tokens.positive)
                    build()
                }
                is License.Result.Bad -> {
                    codeResult.text = r.reason
                    codeResult.setTextColor(Tokens.negative)
                }
            }
        }
        col.addView(saveCode)
        col.addView(codeResult)
        col.addView(row("بصمة الجهاز", StoreInfo.deviceFingerprint(this)))
        col.addView(
            small(
                "الكود بيتحقق منه بمفتاح صاحب البرنامج جوه التطبيق (توقيع Ed25519)، ومربوط برقم موبايلك " +
                    "وبصمة الجهاز ده، وصالح لحد تاريخه. التحديث ما بيشيلش تفعيل موجود."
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
        setTextColor(Tokens.textPrimary)
        setPadding(0, 5, 0, 5)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 13f
        setTextColor(Tokens.textMuted)
        setPadding(0, 8, 0, 4)
    }
}
