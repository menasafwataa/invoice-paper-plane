package com.almandoub.nativeapp

import android.content.Intent
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView

/**
 * **شاشة القفل** (قرار مينا، ٢ يناير ٢٠٢٧): بصمة ← قفل شاشة الموبايل ← رقم البرنامج.
 *
 * القاعدة اللي ما تتكسرش: **مفيش تليفون يفضل مقفول على صاحبه.** فيه دايماً طريق:
 * البصمة، أو قفل شاشة الجهاز، أو الرقم، وآخر طريق نسخة احتياطية على درايف.
 * ومفيش مسح بيانات ولا «امسح بعد ٥ محاولات» — تهدئة بس ([PinGuard]).
 */
class LockActivity : ChildActivity() {

    private lateinit var col: LinearLayout
    private var askedOnce = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(32, 48, 32, 48)
        }
        setContentView(col)
        build()
        // **البصمة الأول** — من غير ما المستخدم يدوس حاجة.
        askBiometric()
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: android.content.Intent?) {
        // نتيجة نافذة قفل شاشة الموبايل (أندرويد ٦–٨) — البصمة/القفل بيرجعوا هنا.
        if (Biometrics.onActivityResult(this, requestCode, resultCode)) return
        super.onActivityResult(requestCode, resultCode, data)
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun build() {
        col.removeAllViews()
        col.addView(TextView(this).apply {
            text = "البرنامج مقفول"
            textSize = 22f
            setTypeface(Fonts.weight(this@LockActivity, Fonts.BOLD))
            setTextColor(Tokens.textPrimary)
            gravity = Gravity.CENTER
        })
        col.addView(TextView(this).apply {
            text = "افتح بالبصمة، أو بقفل شاشة الموبايل، أو بالرقم السري."
            textSize = 14f
            setTextColor(Tokens.textSecondary)
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, dp(20))
        })
        if (Biometrics.canUseFingerprint(this) || Biometrics.canUseDeviceCredential(this)) {
            col.addView(Tokens.action(this, "افتح بالبصمة", primary = true).apply {
                setOnClickListener { askBiometric() }
            })
        }
        val pin = Tokens.field(this).apply {
            hint = "الرقم السري"
            textSize = 18f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            setPadding(dp(14), dp(12), dp(14), dp(14))
        }
        col.addView(pin)
        val status = TextView(this).apply {
            textSize = 13f
            setTextColor(Tokens.negative)
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, dp(8))
        }
        col.addView(status)
        col.addView(Tokens.action(this, "افتح", primary = true).apply {
            setOnClickListener { tryPin(pin, status) }
        })
        col.addView(Tokens.action(this, "نسيت الرقم؟").apply {
            setOnClickListener { forgot() }
        })
    }

    private fun askBiometric() {
        if (askedOnce && !Biometrics.canUseFingerprint(this)) return
        askedOnce = true
        if (!Biometrics.canUseFingerprint(this) && !Biometrics.canUseDeviceCredential(this)) return
        Biometrics.prompt(
            this,
            "افتح البرنامج",
            "البصمة أو قفل شاشة الموبايل.",
            allowDeviceCredential = true,
            onOk = { open() },
            onFail = { /* ما بنقفلش على المستخدم: الرقم لسه قدامه */ },
        )
    }

    private fun tryPin(pin: EditText, status: TextView) {
        PinGuard.message(this)?.let { wait ->
            status.text = wait
            return
        }
        val v = pin.text.toString().trim()
        if (PinStore.verify(this, v)) {
            PinGuard.noteAttempt(this, ok = true)
            open()
            return
        }
        PinGuard.noteAttempt(this, ok = false)
        pin.setText("")
        status.text = PinGuard.message(this) ?: "الرقم غلط — جرّب تاني."
    }

    /** **نسيت الرقم**: البصمة أو قفل الجهاز هو المخرج — وبعدها رقم جديد. */
    private fun forgot() {
        if (!Biometrics.canUseFingerprint(this) && !Biometrics.canUseDeviceCredential(this)) {
            Tokens.dialog(this)
                .setTitle("مفيش طريق بالبصمة")
                .setMessage(
                    "التليفون ده مفيهوش بصمة ولا قفل شاشة، فمفيش طريقة نفتح بيها غير الرقم السري.\n\n" +
                        "بياناتك في النسخة الاحتياطية — رجّعها بعد إعادة تركيب البرنامج، والرقم مش بيروح معاها."
                )
                .setPositiveButton("تمام", null)
                .show()
            return
        }
        Biometrics.prompt(
            this,
            "نسيت الرقم",
            "أكد بالبصمة أو قفل شاشة الموبايل، وبعدها تحط رقم جديد.",
            allowDeviceCredential = true,
            onOk = { newPin() },
            onFail = { why -> toast(why) },
        )
    }

    private fun newPin() {
        val a = Tokens.field(this).apply {
            hint = "رقم جديد (٤–٦ أرقام)"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        val b = Tokens.field(this).apply {
            hint = "تأكيد الرقم"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            addView(a)
            addView(b)
        }
        Tokens.dialog(this)
            .setTitle("رقم سري جديد")
            .setView(box)
            .setPositiveButton("احفظ") { _, _ ->
                val x = a.text.toString().trim()
                val y = b.text.toString().trim()
                when {
                    !Security.validPin(x) -> toast("الرقم لازم يكون من ٤ لـ٦ أرقام.")
                    x != y -> toast("الرقم والتأكيد مش زي بعض.")
                    PinStore.setPin(this, x) -> {
                        PinGuard.reset(this)
                        toast("الرقم اتغيّر — البرنامج فتح.")
                        open()
                    }
                    else -> toast("ما اتحفظش — جرّب تاني.")
                }
            }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun open() {
        PinStore.touch(this)
        startActivity(Intent(this, MainActivity::class.java))
        finish()
    }

    private fun toast(t: String) {
        android.widget.Toast.makeText(this, t, android.widget.Toast.LENGTH_SHORT).show()
    }

    /** الرجوع ما يفتحش البرنامج — القفل شاشة مسدودة بقصد. */
    override fun onBackPressed() {
        // مفيش خروج بالزرار الخلفي.
    }
}
