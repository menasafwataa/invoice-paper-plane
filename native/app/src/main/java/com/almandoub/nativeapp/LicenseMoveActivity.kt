package com.almandoub.nativeapp

import android.os.Bundle
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **انقل تفعيلك من النسخة القديمة** (قرار مينا، ١ يناير ٢٠٢٧).
 *
 * ليه الشاشة دي موجودة: البرنامج ده حزمة تانية (`com.almandoub.nativeapp`) ومتوقّع بمفتاح تاني،
 * فبصمة الجهاز اللي الكود القديم اتوقّع عليها بقت مختلفة. يعني العميل اللي دافع في البرنامج
 * القديم كان بيفتح هنا **مجاني**، وكوده القديم ما بيشتغلش على البصمة الجديدة.
 *
 * الحل: يدخل الكود القديم **والبصمة القديمة** (الاتنين في إعدادات البرنامج القديم)، إحنا نتحقق
 * من توقيع Ed25519 على البصمة القديمة، ونحفظ ترخيص مربوط بجهاز النهاردة.
 *
 * **البصمة القديمة لازمة**: الكود `V2.<موبايل>.<تاريخ>.<توقيع>` مفيهوش البصمة، والتوقيع على
 * `almandoub-license-v2|phone|expires|fingerprint` — فمن غير البصمة القديمة مفيش رسالة نبنيها
 * ونحققها أصلًا.
 *
 * **باب مقفول بعد وقته**: النقل شغال لحد [License.MOVE_UNTIL] بس. اللي اتنقل بيفضل شغال لحد
 * تاريخ ترخيصه، بس مفيش نقل جديد بعد التاريخ ده.
 */
class LicenseMoveActivity : ChildActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        build()
    }

    private fun build() {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(28, 28, 28, 40)
        }
        val scroll = ScrollView(this)
        scroll.addView(col)
        setContentView(scroll)

        col.addView(Tokens.numberView(this, "انقل تفعيلك", Tokens.title).apply { setPadding(0, 0, 0, 8) })
        col.addView(
            Tokens.captionView(
                this,
                "لو كنت دافع في البرنامج القديم، تقدر تنقل تفعيلك هنا من غير ما تدفع تاني. " +
                    "هات الكود من إعدادات البرنامج القديم، ومعاه بصمة الجهاز اللي مكتوبة في نفس الشاشة.",
            ).apply { setPadding(0, 0, 0, 16) },
        )

        val card = Tokens.card(this)
        val codeField = Tokens.field(this, "كود التفعيل القديم").apply { textSize = 16f }
        card.addView(codeField)
        val fpField = Tokens.field(this, "بصمة الجهاز القديمة (XXXXX-XXXXX)").apply { textSize = 16f }
        card.addView(fpField)

        val result = TextView(this).apply {
            textSize = 14f
            setPadding(8, 10, 8, 4)
            setTextColor(Tokens.textSecondary)
        }
        val button = Tokens.action(this, "انقل التفعيل", primary = true)
        button.setOnClickListener {
            // دوسة تانية وهي شغالة: مفيش داعي نبعت طلبين على نفس الترخيص.
            button.isEnabled = false
            result.setTextColor(Tokens.textSecondary)
            result.text = "بتحقق من الكود…"
            val code = codeField.text.toString()
            val fingerprint = fpField.text.toString()
            // **الشغل كله على خيط خلفي**: التحقق (Ed25519) والحفظ (Keystore). الخيط الرئيسي
            // ما بيستناش، والنص «بتحقق…» بيترسم فعلًا بدل ما الشاشة تتجمّد لحد ما يخلص.
            Thread({
                val outcome = LicenseStore.move(this, code, fingerprint)
                runOnUiThread {
                    button.isEnabled = true
                    when (outcome) {
                        is LicenseStore.MoveOutcome.Ok -> {
                            result.text = "تم النقل — النسخة المدفوعة مفعّلة لحد " +
                                Tokens.ltr(outcome.expires) + "."
                            result.setTextColor(Tokens.positive)
                            // الشاشة بتتقفل بعد شوية عشان المستخدم يشوف الرسالة، وبعدها
                            // الإعدادات بتعيد بناء نفسها من الحالة الجديدة.
                            android.os.Handler(android.os.Looper.getMainLooper())
                                .postDelayed({ finish() }, 1800)
                        }
                        is LicenseStore.MoveOutcome.Bad -> {
                            result.text = outcome.reason
                            result.setTextColor(Tokens.negative)
                        }
                    }
                }
            }, "license-move").apply { isDaemon = true }.start()
        }
        card.addView(button)
        card.addView(result)
        col.addView(card)

        val deadline = Tokens.card(this)
        deadline.addView(
            Tokens.captionView(
                this,
                "النقل شغال لحد " + Tokens.ltr(License.MOVE_UNTIL) + ". بعده محتاج كود جديد للجهاز ده.",
            ),
        )
        deadline.addView(
            Tokens.captionView(
                this,
                "الكود بيتحقق منه بمفتاح صاحب البرنامج جوه التطبيق، ومحتاج نت مش محتاج. " +
                    "البصمة القديمة مش سر: هي مجرد رقم بيقول الكود ده اتعمل على أنهي جهاز.",
            ),
        )
        col.addView(deadline)
    }
}
