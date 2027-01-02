package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **الشاشة الوحيدة اللي بتفتح لما العضوية تتقفل** (٢ يناير ٢٠٢٧).
 *
 * العضو اللي اتشال أو اتقفل بيفتح البرنامج فيلاقي رسالة واحدة تقول له السبب، وزرار واحد
 * **«خد نسخة من بياناتك»** — عشان لو عليه شغل يطلّعه ويسلّمه. **مفيش أي شاشة تانية**، ومفيش
 * تنقّل، ومفيش حذف: القفل على الواجهة بس.
 *
 * النسخة بتطلع من نفس مسار البرنامج المشفّر ([BackupExport]) وبعد كلمة سر النسخة
 * ([BackupPasswordPrompt]) — مفيش ملف خام فيه أرصدة بيتحط على واتساب.
 */
class MemberClosedActivity : Activity() {

    companion object {
        const val EXTRA_STATE = "member_state"
        private const val REQ_SAVE = 91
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
            setPadding(0, 0, 0, 20)
        })
        col.addView(TextView(this).apply {
            text = "بياناتك على الجهاز زي ما هي. لو محتاج تطلّع نسخة منها قبل ما تسلّم، اضغط الزرار."
            textSize = 14f
            setTextColor(Tokens.textMuted)
            setPadding(0, 0, 0, 20)
        })

        // **الزرار الوحيد**: نسخة من بياناته.
        val take = Tokens.action(this, "خد نسخة من بياناتك", primary = true)
        take.setOnClickListener { takeCopy() }
        col.addView(take)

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

    /** كلمة سر النسخة أول، وبعدها مكان الحفظ، وبعدها التصدير على خيط خلفي. */
    private fun takeCopy() {
        if (busy) return
        val db = try {
            AndroidDb.get(this)
        } catch (e: Throwable) {
            status.text = "مش قادر أفتح البيانات: ${e.message}"
            return
        }
        try {
            BackupPasswordPrompt.ensure(this) { askWhere(db) }
        } catch (e: Throwable) {
            status.text = "مش قادر أجهّز النسخة: ${e.message}"
        }
    }

    private fun askWhere(db: BackupStore) {
        val name = "بياناتي-" + CairoTime.fileNameStamp() + ".json.gz"
        val i = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/gzip"
            putExtra(Intent.EXTRA_TITLE, name)
        }
        startActivityForResult(i, REQ_SAVE)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_SAVE || resultCode != RESULT_OK) return
        val uri: Uri = data?.data ?: return
        write(uri)
    }

    private fun write(uri: Uri) {
        busy = true
        status.text = "بيكتب النسخة…"
        Thread {
            var message: String
            try {
                val db = AndroidDb.get(this)
                BackupExport.toUri(this, db, uri)
                message = "✓ النسخة اتحفظت. تقدر تسلّمها لصاحب الحساب."
            } catch (e: Throwable) {
                message = "النسخة فشلت: ${e.message}"
            }
            runOnUiThread {
                busy = false
                status.text = message
            }
        }.start()
    }
}
