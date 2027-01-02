package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **الشاشة الوحيدة اللي بتفتح لما العضوية تتقفل** (٢ يناير ٢٠٢٧).
 *
 * العضو اللي اتشال أو اتقفل بيفتح البرنامج فيلاقي رسالة واحدة تقول له السبب، وزرار واحد يطلّعه
 * من القفل: **«افصل الجهاز عن العضو»** بكود من صاحب الحساب أو رقمه السري.
 *
 * **مفيش تصدير ولا نسخة** (قرار ٢ يناير ٢٠٢٧): الزرار الأول كان «خد نسخة من بياناتك» وده كان
 * بيطلّع **قاعدة الشركة كلها** (فواتير وأرصدة وعملاء) لعضو اتشال، وبكلمة سر بيعملها هو. بيانات
 * الشركة ملك صاحب الحساب، وهو اللي عنده النسخة.
 *
 * ومفيش حذف: القفل على الواجهة بس، وبيانات العضو زي ما هي على الجهاز.
 */
class MemberClosedActivity : Activity() {

    companion object {
        const val EXTRA_STATE = "member_state"
    }

    private var state: MemberState = MemberState.REMOVED
    private lateinit var status: TextView
    private var busy = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        state = try {
            MemberState.valueOf(intent.getStringExtra(EXTRA_STATE) ?: "")
        } catch (e: Throwable) {
            MemberState.REMOVED
        }
        build()
    }

    private fun build() {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(40, 40, 40, 40)
        }
        col.addView(TextView(this).apply {
            text = if (state == MemberState.LOCKED) "حسابك مقفول" else "تم إلغاء عضويتك في الشركة"
            textSize = Tokens.title
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Tokens.textPrimary)
            setPadding(0, 0, 0, 12)
        })
        col.addView(TextView(this).apply {
            text = if (state == MemberState.LOCKED) {
                "حسابك على الجهاز ده مقفول — كلّم صاحب الحساب."
            } else {
                "تم إلغاء عضويتك في الشركة — كلّم صاحب الحساب."
            }
            textSize = 16f
            setTextColor(Tokens.textSecondary)
            setPadding(0, 0, 0, 16)
        })
        col.addView(TextView(this).apply {
            text = "بياناتك على الجهاز زي ما هي — مفيش حاجة اتشالت."
            textSize = 14f
            setTextColor(Tokens.textMuted)
            setPadding(0, 0, 0, 24)
        })

        // **مخرجين، والاتنين بإثبات** (٢ يناير ٢٠٢٧):
        // ١) «عندي كود» — كود عضو نشط عمله صاحب الحساب. ده اللي بيمشي في الحالة العادية: العضو
        //    اتشال من نسخة قديمة، أو صاحب الحساب داله كود جديد.
        // ٢) «افصل الجهاز عن العضو» — رقم صاحب الحساب نفسه، والجهاز يرجع له.
        // **مفيش تصدير هنا**: بيانات الشركة ملك صاحب الحساب، والزرار ده مخرج مش نسخة.
        val code = Tokens.action(this, "عندي كود", primary = true)
        code.setOnClickListener { askCode() }
        col.addView(code)

        val exit = Tokens.action(this, "افصل الجهاز عن العضو")
        exit.setOnClickListener { askOwnerPin() }
        col.addView(exit)

        status = TextView(this).apply {
            textSize = 14f
            setTextColor(Tokens.textMuted)
            setPadding(0, 16, 0, 0)
        }
        col.addView(status)

        val scroll = ScrollView(this)
        scroll.addView(col)
        setContentView(scroll)
    }

    /** **كود عضو** — المخرج العادي: أي عضو نشط بكوده بيفكّ الجهاز. */
    private fun askCode() {
        val field = Tokens.field(this, "كود العضو")
        Tokens.dialog(this)
            .setTitle("عندي كود")
            .setMessage("اكتب الكود اللي صاحب الحساب داهولك. الكود بيحدد وظيفتك على الجهاز.")
            .setView(field)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("تمام") { _, _ -> useCode(field.text.toString().trim()) }
            .show()
    }

    private fun useCode(typed: String) {
        if (busy) return
        if (typed.isEmpty()) {
            status.text = "اكتب الكود."
            return
        }
        busy = true
        status.text = "بيتأكد…"
        Thread {
            var done: String? = null
            var error: String? = null
            try {
                val db = AndroidDb.get(this)
                // **رد واحد لكل حالة**: كود غلط أو عضو مقفول أو كود منتهي — نفس الجملة، عشان
                // اللي ماسك الجهاز ما يعرفش أي واحدة فيهم.
                val member = db.memberByCode(typed)
                if (member == null) {
                    error = "الكود مش صح."
                } else {
                    val refusal = StoreInfo.adoptMember(this, member.id, member.roleKey)
                    if (refusal == StoreInfo.PIN_REQUIRED) {
                        error = "الجهاز عليه بيانات صاحب الحساب — محتاج رقمه السري من زرار «افصل الجهاز عن العضو»."
                    } else if (refusal != null) {
                        error = refusal
                    } else {
                        done = "الجهاز بقى على وظيفة «${member.roleName}»."
                    }
                }
            } catch (e: Throwable) {
                error = "حصل خطأ: ${e.message}"
            }
            showResult(done, error)
        }.start()
    }

    /** **رقم صاحب الحساب** — الجهاز يرجع لصاحب الحساب (مش بس «مش مربوط»). */
    private fun askOwnerPin() {
        val field = Tokens.field(this, "رقم صاحب الحساب").apply {
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        Tokens.dialog(this)
            .setTitle("افصل الجهاز عن العضو")
            .setMessage("الجهاز هيرجع لصاحب الحساب. اكتب رقمه السري.")
            .setView(field)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("تمام") { _, _ -> proveOwner(field.text.toString().trim()) }
            .show()
    }

    private fun proveOwner(typed: String) {
        if (busy) return
        if (typed.isEmpty()) {
            status.text = "اكتب رقم صاحب الحساب."
            return
        }
        busy = true
        status.text = "بيتأكد…"
        Thread {
            var done: String? = null
            var error: String? = null
            try {
                if (StoreInfo.hasRolePin(this) && StoreInfo.checkRolePin(this, typed)) {
                    StoreInfo.exitToOwner(this)
                    done = "الجهاز رجع لصاحب الحساب."
                } else {
                    error = "الرقم مش صح."
                }
            } catch (e: Throwable) {
                error = "حصل خطأ: ${e.message}"
            }
            showResult(done, error)
        }.start()
    }

    /** النتيجة على الخيط الرئيسي: نجاح ⇒ الرئيسية، فشل ⇒ رسالة واحدة. */
    private fun showResult(done: String?, error: String?) {
        runOnUiThread {
            busy = false
            if (done == null) {
                status.text = error ?: "مش قادر أتحقق."
                return@runOnUiThread
            }
            status.text = done
            startActivity(Intent(this, MainActivity::class.java))
            finish()
        }
    }
}
