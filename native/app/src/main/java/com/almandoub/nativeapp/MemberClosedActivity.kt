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
 * **نسخة العضو من شغله** (قرار ٢ يناير ٢٠٢٧): الزرار القديم «خد نسخة من بياناتك» كان بيطلّع
 * **قاعدة الشركة كلها** (فواتير وأرصدة وعملاء) لعضو اتشال. دلوقتي الزرار بيطلّع **مستنداته هو
 * بس** — فواتيره وسنداته — من غير عملاء ولا أصناف ولا أسعار ولا أرصدة؛ دي ملك صاحب الحساب
 * والنسخة الكاملة عنده في شاشة النسخ الاحتياطي. **وصاحب الحساب ما بيشوفش الزرار ده** أصلًا.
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

        // **نسخة العضو من شغله** (٢ يناير ٢٠٢٧): مستنداته هو بس — مش بيانات الشركة.
        // **صاحب الحساب ما بيشوفهاش**: النسخة الكاملة عنده في شاشة النسخ الاحتياطي.
        if (showsDocsButton()) {
            val docs = Tokens.action(this, "خد نسخة من شغلك")
            docs.setOnClickListener { askDocs() }
            col.addView(docs)
        }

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

    /**
     * الزرار بيظهر للعضو اللي ليه شغل على الجهاز — **مش لصاحب الحساب**.
     *
     * الجهاز المربوط بمالك (أو جهاز فاضي بلا عضو) مش بياخد الزرار: بيانات الشركة كلها ملكه
     * وبتطلع من شاشة النسخ الاحتياطي.
     */
    private fun showsDocsButton(): Boolean {
        val me = try { StoreInfo.deviceMemberId(this) } catch (e: Throwable) { null }
        if (me.isNullOrBlank()) return false
        return try { StoreInfo.roleOf(this) != Role.OWNER } catch (e: Throwable) { true }
    }

    /** تأكيد قبل التصدير: بيقول بالحرف إيه اللي بيطلع وإيه اللي ما بيطلعش. */
    private fun askDocs() {
        Tokens.dialog(this)
            .setTitle("خد نسخة من شغلك")
            .setMessage(
                "هتطلع نسخة فيها **مستنداتك إنت بس**: فواتيرك وسنداتك وبنودها.\n\n" +
                    "مش فيها عملاء ولا أصناف ولا أسعار ولا أرصدة — دي بيانات الشركة.\n\n" +
                    "الملف بيتحفظ بره البرنامج (واتساب أو درايف)، وهو للقراءة مش للاستعادة.",
            )
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("طلّعها") { _, _ -> shareDocs() }
            .show()
    }

    /** بيطلّع الملف في الخلفية، وبعدين يفتح المشاركة. لو مفيش مستندات: رسالة، ومفيش ملف. */
    private fun shareDocs() {
        if (busy) return
        busy = true
        status.text = "بيجهّز النسخة…"
        Thread {
            var file: java.io.File? = null
            var counts: BackupStore.MemberDocs? = null
            var error: String? = null
            try {
                val db = AndroidDb.get(this)
                val target = java.io.File(
                    ShareCache.dir(this),
                    "member-docs-" + CairoTime.fileNameStamp() + ".json",
                )
                target.outputStream().use { out ->
                    val result = db.exportMemberDocuments(StoreInfo.deviceMemberId(this), out)
                    counts = result.first
                    error = result.second
                }
                if (error == null) file = target else target.delete()
            } catch (e: Throwable) {
                error = "حصل خطأ: ${e.message}"
            }
            runOnUiThread {
                busy = false
                val ready = file
                val done = counts
                if (ready == null || done == null) {
                    status.text = error ?: "مش قادر أطلّع النسخة."
                    return@runOnUiThread
                }
                status.text = "النسخة جاهزة: ${done.invoices} فاتورة و${done.vouchers} سند."
                sendFile(ready)
            }
        }.start()
    }

    /** المشاركة من `cache/share/` بس — الـFileProvider مش بيدّي أي ملف تاني في التطبيق. */
    private fun sendFile(file: java.io.File) {
        try {
            val uri = androidx.core.content.FileProvider.getUriForFile(this, "$packageName.files", file)
            val i = Intent(Intent.ACTION_SEND).apply {
                type = "application/json"
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, "مستنداتي")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(i, "خد نسخة من شغلك"))
        } catch (e: Throwable) {
            android.widget.Toast.makeText(
                this,
                "المشاركة فشلت: " + (e.message ?: e.javaClass.simpleName),
                android.widget.Toast.LENGTH_LONG,
            ).show()
        }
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
