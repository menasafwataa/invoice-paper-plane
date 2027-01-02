package com.almandoub.nativeapp

import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **الدخول بكود العضو** (١ يناير ٢٠٢٧) — من طلب مينا: «كل اسم يتضاف المالك يحدد صلاحياته،
 * وبيبعته له كود يدخل منه».
 *
 * الكود بيتكتب هنا، والجهاز بيربط نفسه بالعضو: وظيفته، والتخصيص بالاسم، وختم `created_by`
 * على كل مستند جديد. **شغال من غير نت ومن غير واتساب** — كل الحساب في قاعدة الجهاز.
 *
 * **ما بيمسحش بيانات**: الربط تفضيلات على الجهاز بس (`StoreInfo.adoptMember`)، وفلتر المستندات
 * هو اللي يخبّي شغل حد تاني.
 */
/** حارس محاولات الكود — مفاتيح منفصلة عن رقم صاحب الحساب. */
private const val CODE_GUARD_NS = "code:"

/** أقل طول مقبول للكود — ٦ أرقام زي اللي المالك بيولّده. */
private const val MIN_CODE_LEN = 6

class JoinActivity : ChildActivity() {

    private lateinit var code: android.widget.EditText
    private lateinit var status: TextView
    private var busy = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(28, 28, 28, 40)
        }
        val scroll = ScrollView(this)
        scroll.addView(col)

        col.addView(title("الدخول بكود العضو"))
        col.addView(
            small(
                "خد الكود من صاحب الحساب واكتبه هنا. الكود بيربط الجهاز بشغلك انت بس — " +
                    "مش بيحتاج نت ولا واتساب.",
            )
        )

        code = Tokens.field(this).apply {
            hint = "الكود"
            textSize = 20f
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
        }
        col.addView(code)

        status = TextView(this).apply {
            textSize = 14f
            setTextColor(Tokens.negative)
            setPadding(0, 12, 0, 0)
        }
        col.addView(status)

        col.addView(Tokens.action(this, "دخول", primary = true).apply { setOnClickListener { join() } })

        // **مين على الجهاز دلوقتي**: لو حد مربوط، بنقوله — والكود الجديد بيستبدله.
        val current = StoreInfo.deviceMemberId(this)
        if (current != null) {
            val name = try {
                // **`peek` مش `get`**: السطر ده للعرض بس — ما بيفتحش القاعدة على الـmain thread.
                AndroidDb.peek()?.members()?.firstOrNull { it.id == current }?.name
            } catch (e: Throwable) {
                null
            }
            col.addView(small("الجهاز مربوط دلوقتي بـ: " + (name ?: current) + ". كود جديد بيستبدله."))
        }

        setContentView(scroll)
    }

    private fun join() {
        if (busy) return
        // **حارس المحاولات** (عيب ٤٤): الكود زي الرقم السري — من غير عدّاد، أي حد ماسك
        // التليفون يجرّب لحد ما يدخل. نفس `PinGuard` بتاع المالك بمفاتيح منفصلة.
        PinGuard.message(this, CODE_GUARD_NS)?.let {
            status.text = it
            return
        }
        val typed = code.text.toString().trim()
        if (typed.isEmpty()) {
            status.text = "اكتب الكود الأول."
            return
        }
        if (typed.length < MIN_CODE_LEN) {
            status.text = "الكود $MIN_CODE_LEN أرقام."
            return
        }
        busy = true
        status.text = ""
        Thread {
            val member = try {
                AndroidDb.get(this).memberByCode(typed)
            } catch (e: Throwable) {
                null
            }
            runOnUiThread {
                busy = false
                if (member == null) {
                    // **نفس الرد لكل حالة**: الكود غلط أو منتهي أو العضو مقفول — ما بنقولش
                    // للمهاجم أي واحدة فيهم. والتأخير التصاعدي بيتحسب هنا.
                    val locked = PinGuard.noteAttempt(this, false, CODE_GUARD_NS)
                    status.text = if (locked > 0) {
                        PinGuard.message(this, CODE_GUARD_NS)
                            ?: "محاولات كتير غلط — استنى شوية وجرّب تاني."
                    } else {
                        "الكود مش صح أو انتهت صلاحيته. اطلب كود جديد من صاحب الحساب."
                    }
                    return@runOnUiThread
                }
                // محاولة ناجحة بتصفّر العدّاد
                PinGuard.noteAttempt(this, true, CODE_GUARD_NS)
                val error = StoreInfo.adoptMember(this, member.id, member.roleKey)
                if (error == StoreInfo.PIN_REQUIRED) {
                    // **الجهاز عليه بيانات صاحب الحساب** (عيب ٤٥): الربط بينزّل الدور، فمحتاج
                    // رقمه السري. من غيره أي حد بكود مندوب كان ياخد تليفون المالك.
                    askOwnerPin(member)
                    return@runOnUiThread
                }
                if (error != null) {
                    status.text = error
                    return@runOnUiThread
                }
                Tokens.dialog(this)
                    .setMessage("أهلاً ${member.name} — الجهاز بقى على وظيفة «${member.roleName}».")
                    .setPositiveButton("تمام") { _, _ ->
                        startActivity(Intent(this, MainActivity::class.java))
                        finish()
                    }
                    .setOnCancelListener {
                        startActivity(Intent(this, MainActivity::class.java))
                        finish()
                    }
                    .show()
            }
        }.start()
    }

    /** رقم صاحب الحساب قبل النزول من دور أعلى — ولو غلط ما بيتغيّرش حاجة. */
    private fun askOwnerPin(member: BackupStore.Member) {
        val field = Tokens.field(this, "رقم صاحب الحساب").apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        Tokens.dialog(this)
            .setTitle("محتاج رقم صاحب الحساب")
            .setMessage("الجهاز ده عليه بيانات صاحب الحساب. الربط بيدخّله على وظيفة «${member.roleName}»، فمحتاج رقمه السري الأول.")
            .setView(field)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("تمام") { _, _ ->
                val error = StoreInfo.adoptMember(this, member.id, member.roleKey, field.text.toString())
                if (error != null) {
                    status.text = if (error == StoreInfo.PIN_REQUIRED) "الرقم مش صح — الجهاز زي ما هو." else error
                    return@setPositiveButton
                }
                Tokens.dialog(this)
                    .setMessage("أهلاً ${member.name} — الجهاز بقى على وظيفة «${member.roleName}».")
                    .setPositiveButton("تمام") { _, _ ->
                        startActivity(Intent(this, MainActivity::class.java))
                        finish()
                    }
                    .show()
            }
            .show()
    }

    private fun title(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 22f
        setTypeface(typeface, Typeface.BOLD)
        setTextColor(Tokens.textPrimary)
        setPadding(0, 0, 0, 10)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 14f
        setTextColor(Tokens.textMuted)
        setPadding(0, 6, 0, 10)
    }
}
