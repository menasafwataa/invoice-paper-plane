package com.almandoub.nativeapp

import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **الأمان** (قرار مينا، ٢ يناير ٢٠٢٧): رقم سري · بصمة · رقم للحذف · إخفاء المبالغ · قفل بعد مدة.
 *
 * القواعد اللي الشاشة دي بتلتزم بيها:
 * · **الرقم بيقفل الشاشة بس** — مش بيشفّر القاعدة، ومش بيمنع الاسترجاع، ومفيش أي مسح بيانات.
 * · **البصمة إلزامية مع الرقم أول مرة** (طلب مينا): ممنوع رقم من غير بصمة إلا لو التليفون مفيهوش،
 *   وساعتها الشاشة بتقول الطريق الأخير (نسخة على درايف) قبل ما تكمّل.
 * · **تغيير الرقم بالبصمة الأول** — البصمة هي تصريح التغيير ومخرج «نسيت الرقم».
 * · **مفيش مفتاح بيبان مفعّل وهو مش شغال**: أي مفتاح بيتحفظ بعد ما التنفيذ ينجح، لا قبلها.
 */
class SecurityActivity : ChildActivity() {

    private lateinit var col: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **بوابة الدور على الشاشة نفسها** (٢ يناير ٢٠٢٧): مش على الزرار — فأي Intent من أي
        // مكان بيتقفل، مش بس اللي من القايمة.
        if (StoreInfo.blocked(this, "settings", "الأمان")) return
        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 16, 24, 96)
        }
        setContentView(ScrollView(this).apply {
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            addView(col)
        })
        build()
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: android.content.Intent?) {
        // نتيجة نافذة قفل شاشة الموبايل (أندرويد ٦–٨) — البصمة/القفل بيرجعوا هنا.
        if (Biometrics.onActivityResult(this, requestCode, resultCode)) return
        super.onActivityResult(requestCode, resultCode, data)
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun build() {
        col.removeAllViews()
        if (PinStore.hasPin(this)) pinOn() else pinOff()
        deletePinCard()
        hideAmountsCard()
        lockAfterCard()
        logoutCard()
    }

    // ——— الرقم السري ———

    private fun pinOff() {
        col.addView(title("قفل البرنامج برقم سري"))
        col.addView(small(
            "الرقم بيمنع حد ماسك تليفونك من إنه يفتح البرنامج. " +
                "مش بيشفّر بياناتك ومش بيمنعك من استرجاع نسختك."
        ))
        val pin = field("الرقم السري (٤–٦ أرقام)")
        val again = field("تأكيد الرقم")
        col.addView(pin)
        col.addView(again)
        col.addView(Tokens.action(this, "احفظ الرقم", primary = true).apply {
            setOnClickListener {
                val a = pin.text.toString().trim()
                val b = again.text.toString().trim()
                when {
                    !Security.validPin(a) -> toast("الرقم لازم يكون من ٤ لـ٦ أرقام.")
                    a != b -> toast("الرقم والتأكيد مش زي بعض.")
                    else -> savePinWithBiometrics(a)
                }
            }
        })
    }

    /**
     * **الرقم + البصمة مع بعض** (طلب مينا): بعد حفظ الرقم، الشاشة بتطلب البصمة على طول.
     * لو التليفون مفيهوش بصمة ولا قفل شاشة، بتشرح الطريق الأخير وتسمح بالرقم لوحده.
     */
    private fun savePinWithBiometrics(pin: String) {
        if (Biometrics.canUseFingerprint(this) || Biometrics.canUseDeviceCredential(this)) {
            Biometrics.prompt(
                this,
                "اربط بصمتك بالبرنامج",
                "البصمة هي اللي هتفتح البرنامج وتسمح بتغيير الرقم.",
                allowDeviceCredential = true,
                onOk = {
                    if (PinStore.setPin(this, pin)) {
                        toast("الرقم اتسجل، والبصمة اتظبطت.")
                        build()
                    } else toast("الرقم مش صالح.")
                },
                onFail = { why ->
                    toast("البصمة ما اتظبطتش: $why — جرّب تاني.")
                },
            )
            return
        }
        Tokens.dialog(this)
            .setTitle("مفيش بصمة على التليفون")
            .setMessage(
                Biometrics.missingMessage(this) + "\n\n" +
                    "تحب تسجّل بصمة أو قفل شاشة من إعدادات الموبايل الأول؟"
            )
            .setPositiveButton("افتح الإعدادات") { _, _ ->
                try {
                    startActivity(Intent(Settings.ACTION_BIOMETRIC_ENROLL))
                } catch (e: Throwable) {
                    try {
                        startActivity(Intent(Settings.ACTION_SECURITY_SETTINGS))
                    } catch (ignored: Throwable) {
                    }
                }
            }
            .setNeutralButton("كمّل بالرقم بس") { _, _ ->
                if (PinStore.setPin(this, pin)) {
                    toast("الرقم اتسجل — من غير بصمة.")
                    build()
                } else toast("الرقم مش صالح.")
            }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun pinOn() {
        col.addView(title("قفل البرنامج"))
        col.addView(small("البرنامج مقفول برقم سري. البصمة (لو متسجلة) بتفتحه الأول، والرقم بديلها."))
        col.addView(Tokens.action(this, "تغيير الرقم السري").apply {
            setOnClickListener { changePin() }
        })
        col.addView(Tokens.action(this, "شيل الرقم السري").apply {
            setOnClickListener {
                Biometrics.prompt(
                    this@SecurityActivity,
                    "تأكيد بالبصمة",
                    "عشان نقدر نشيل الرقم السري.",
                    allowDeviceCredential = true,
                    onOk = {
                        PinStore.clearPin(this@SecurityActivity)
                        toast("الرقم اتشال — البرنامج بقى يفتح من غير رقم.")
                        build()
                    },
                    onFail = { why -> toast("ما اتشالش: $why") },
                )
            }
        })
    }

    /** **تغيير الرقم**: بصمة الأول (تصريح التغيير) وبعدها رقم جديد — ومش بيسأل عن القديم. */
    private fun changePin() {
        Biometrics.prompt(
            this,
            "تأكيد بالبصمة",
            "عشان تغيّر الرقم السري.",
            allowDeviceCredential = true,
            onOk = {
                val pin = field("الرقم الجديد (٤–٦ أرقام)")
                val again = field("تأكيد الرقم الجديد")
                val box = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    addView(pin)
                    addView(again)
                }
                Tokens.dialog(this)
                    .setTitle("رقم سري جديد")
                    .setView(box)
                    .setPositiveButton("احفظ") { _, _ ->
                        val a = pin.text.toString().trim()
                        val b = again.text.toString().trim()
                        when {
                            !Security.validPin(a) -> toast("الرقم لازم يكون من ٤ لـ٦ أرقام.")
                            a != b -> toast("الرقم والتأكيد مش زي بعض.")
                            PinStore.setPin(this, a) -> {
                                toast("الرقم اتغيّر.")
                                build()
                            }
                            else -> toast("ما اتحفظش — جرّب تاني.")
                        }
                    }
                    .setNegativeButton("إلغاء", null)
                    .show()
            },
            onFail = { why -> toast("ما اتغيّرش: $why") },
        )
    }

    // ——— رقم سري للحذف ———

    private fun deletePinCard() {
        col.addView(title("رقم سري للحذف"))
        col.addView(small("لو ظابطه، حذف أي فاتورة أو سند بيطلب الرقم ده — حماية من الحذف بالغلط."))
        val pin = field("رقم الحذف (٤–٦ أرقام)")
        col.addView(pin)
        col.addView(Tokens.action(this, "احفظ رقم الحذف", primary = true).apply {
            setOnClickListener {
                val v = pin.text.toString().trim()
                if (!Security.validPin(v)) {
                    toast("الرقم لازم يكون من ٤ لـ٦ أرقام.")
                    return@setOnClickListener
                }
                if (PinStore.setDeletePin(this@SecurityActivity, v)) {
                    pin.setText("")
                    toast("رقم الحذف اتسجل.")
                }
            }
        })
        if (PinStore.hasDeletePin(this)) {
            col.addView(small("رقم الحذف مفعّل."))
            col.addView(Tokens.action(this, "شيل رقم الحذف").apply {
                setOnClickListener {
                    PinStore.clearDeletePin(this@SecurityActivity)
                    toast("رقم الحذف اتشال.")
                    build()
                }
            })
        } else {
            col.addView(small("مفيش رقم حذف — الحذف بيسأل تأكيد بس."))
        }
    }

    // ——— إخفاء المبالغ ———

    private fun hideAmountsCard() {
        col.addView(title("إخفاء المبالغ"))
        val sw = android.widget.Switch(this).apply {
            isChecked = Amounts.hidden
            text = "كل الأرقام المالية نجوم لحد ما تدوس عليها"
            textSize = 16f
            setTextColor(Tokens.textPrimary)
            setOnCheckedChangeListener { _, on ->
                Amounts.set(this@SecurityActivity, on)
                toast(if (on) "المبالغ بقت مخفية." else "المبالغ بانت تاني.")
            }
        }
        col.addView(sw)
        col.addView(small("المطبوعات والملفات المصدَّرة مش بتتأثر — الأرقام فيها زي ما هي."))
    }

    // ——— القفل بعد مدة ———

    private fun lockAfterCard() {
        col.addView(title("القفل بعد مدة"))
        val current = PinStore.lockAfter(this)
        col.addView(small("بعد قد إيه يطلب البصمة أو الرقم تاني: " + current.label))
        col.addView(Tokens.action(this, "غيّر المدة").apply {
            setOnClickListener {
                val labels = Security.LockAfter.entries.map { it.label }.toTypedArray()
                Tokens.dialog(this@SecurityActivity)
                    .setTitle("القفل بعد مدة")
                    .setSingleChoiceItems(labels, Security.LockAfter.entries.indexOf(current)) { d, which ->
                        PinStore.setLockAfter(this@SecurityActivity, Security.LockAfter.entries[which])
                        d.dismiss()
                        build()
                    }
                    .setNegativeButton("إلغاء", null)
                    .show()
            }
        })
    }

    private fun logoutCard() {
        col.addView(title("تسجيل الخروج"))
        col.addView(small("بيخرج من البرنامج ويرجع لشاشة القفل. بياناتك زي ما هي."))
        col.addView(Tokens.action(this, "تسجيل الخروج").apply {
            setOnClickListener {
                PinStore.touch(this@SecurityActivity)
                val i = Intent(this@SecurityActivity, LockActivity::class.java)
                i.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
                startActivity(i)
                finish()
            }
        })
    }

    // ——— عناصر ———

    private fun field(hintText: String): EditText = Tokens.field(this).apply {
        hint = hintText
        textSize = 16f
        inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
    }

    private fun title(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 18f
        setTypeface(Fonts.weight(this@SecurityActivity, Fonts.BOLD))
        setTextColor(Tokens.textPrimary)
        setPadding(4, dp(18), 4, dp(6))
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 13f
        setTextColor(Tokens.textSecondary)
        setPadding(4, dp(2), 4, dp(6))
    }

    private fun toast(t: String) {
        android.widget.Toast.makeText(this, t, android.widget.Toast.LENGTH_SHORT).show()
    }
}
