package com.almandoub.nativeapp

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Typeface
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **الفريق**: مين معاه إيه. القواعد نفسها في `Roles.kt` (منقولة من البرنامج الحالي):
 * المالك بس اللي بيغيّر الأدوار ويشيل أعضاء، والملكية بتتنقل من مكان تاني مش من هنا.
 * وكل رفض بيقول سببه بالعربي بدل ما الزرار ما يعملش حاجة.
 */
class TeamActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var col: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try { buildUi() } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun buildUi() {
        db = AndroidDb.get(this)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this)
        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 16, 24, 96)
        }
        scroll.addView(col)
        root.addView(scroll)
        setContentView(root)
        render()
    }

    /**
     * **دور الجهاز**: الدور اللي التطبيق شغال بيه على التليفون ده. تغييره أخطر حاجة في البرنامج
     * (بيفتح الأرباح والأرصدة والإدارة)، فمش بدوسة: صاحب الحساب بس + رقم سري.
     */
    private fun deviceRoleCard(me: Role): LinearLayout {
        val card = Tokens.card(this)
        card.addView(title("دور الجهاز"))
        card.addView(small("دورك الحالي: ${me.label}"))
        if (me != Role.OWNER) {
            card.addView(small("تغيير دور الجهاز لصاحب الحساب بس — أي دور تاني ما بيقدرش يرفّع نفسه."))
            return card
        }
        if (!StoreInfo.hasRolePin(this)) {
            card.addView(small("اعمل رقم سري الأول — من غيره مفيش تغيير دور."))
            val set = Tokens.action(this, "اعمل رقم سري", primary = true)
            set.setOnClickListener { askNewPin() }
            card.addView(set)
        } else {
            card.addView(small("التغيير محتاج الرقم السري بتاع صاحب الحساب."))
        }
        for (r in listOf(Role.MANAGER, Role.SUPERVISOR, Role.REP)) {
            if (r == me) continue
            val b = Tokens.action(this, "خلّي الدور: ${r.label}")
            b.setOnClickListener { askPinThenChange(r) }
            card.addView(b)
        }
        return card
    }

    /** رقم سري جديد: مرتين، والرقم ما بيتخزنش نص — بيتخزن هشّه بملح. */
    private fun askNewPin() {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 8, 24, 0)
        }
        val first = Tokens.field(this, "الرقم السري").apply {
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        val second = Tokens.field(this, "تاني مرة").apply {
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        box.addView(first)
        box.addView(second)
        Tokens.dialog(this)
            .setTitle("رقم سري لصاحب الحساب")
            .setView(box)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("احفظ") { _, _ ->
                val a = first.text.toString().trim()
                val b = second.text.toString().trim()
                val err = when {
                    a != b -> "الرقمين مش زي بعض."
                    else -> StoreInfo.setRolePin(this, a)
                }
                if (err != null) {
                    Tokens.dialog(this).setMessage(err).setPositiveButton("تمام", null).show()
                } else {
                    Tokens.dialog(this).setMessage("الرقم السري اتسجل.").setPositiveButton("تمام", null).show()
                }
                render()
            }
            .show()
    }

    /** الرقم السري قبل أي تغيير دور — ولو غلط الدور ما بيتغيّرش. */
    private fun askPinThenChange(next: Role) {
        if (!StoreInfo.hasRolePin(this)) {
            Tokens.dialog(this).setMessage("اعمل رقم سري الأول.").setPositiveButton("تمام", null).show()
            return
        }
        val field = Tokens.field(this, "الرقم السري").apply {
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 8, 24, 0)
        }
        box.addView(field)
        Tokens.dialog(this)
            .setTitle("تغيير الدور لـ${next.label}")
            .setView(box)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("غيّر") { _, _ ->
                val err = StoreInfo.changeRole(this, next, field.text.toString())
                Tokens.dialog(this)
                    .setMessage(err ?: "الدور بقى ${next.label}.")
                    .setPositiveButton("تمام", null)
                    .show()
                render()
            }
            .show()
    }

    private fun render() {
        col.removeAllViews()
        val me = StoreInfo.roleOf(this)
        col.addView(title("الفريق"))
        col.addView(small("دورك: ${me.label}. ${if (me == Role.OWNER) "أنت اللي بتضيف وتغيّر الأدوار." else "تغيير الأدوار لصاحب الحساب بس."}"))

        // ——— دور الجهاز: تغييره برقم سري، وصاحب الحساب بس ———
        col.addView(deviceRoleCard(me))

        val members = db.members()
        if (members.isEmpty()) col.addView(small("مفيش أعضاء لسه — التطبيق شغال بمستخدم واحد."))
        for (m in members) {
            val row = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, 12, 0, 12) }
            row.addView(
                TextView(this).apply {
                    text = "${m.name} · ${m.role.label}" + (if (m.locked) " · مقفول" else "")
                    textSize = Tokens.body
                    setTypeface(typeface, Typeface.BOLD)
                    setTextColor(if (m.locked) Tokens.negative else Tokens.textPrimary)
                }
            )
            if (m.phone.isNotBlank()) row.addView(small(Tokens.ltr(m.phone)))
            // **الأزرار لصاحب الحساب بس**: غير المالك بيشوف القايمة للقراءة، والقواعد نفسها
            // بتتحقق في `BackupStore` (مش في الشاشة بس).
            if (capabilities(me).manageTeam) {
                val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
                val roleBtn = Tokens.action(this, "").apply { text = "تغيير الدور" }
                roleBtn.setOnClickListener { pickRole(m) }
                val lockBtn = Tokens.action(this, "").apply { text = if (m.locked) "فتح" else "قفل" }
                lockBtn.setOnClickListener {
                    val err = db.setMemberLocked(me, m.id, !m.locked)
                    if (err == null) render() else say(err)
                }
                val delBtn = Tokens.action(this, "").apply { text = "حذف" }
                delBtn.setOnClickListener {
                    val err = db.removeMember(me, m.id, isSelf = false)
                    if (err == null) render() else say(err)
                }
                actions.addView(roleBtn); actions.addView(lockBtn); actions.addView(delBtn)
                row.addView(actions)
            }
            col.addView(row)
        }

        if (capabilities(me).manageTeam) {
            col.addView(title("إضافة عضو"))
            val name = Tokens.field(this).apply { hint = "الاسم"; textSize = 16f }
            val phone = Tokens.field(this).apply { hint = "الموبايل"; textSize = 16f }
            col.addView(name); col.addView(phone)
            val add = Tokens.action(this, "").apply { text = "أضف مندوب" }
            add.setOnClickListener {
                if (name.text.isBlank()) { say("اكتب اسم العضو الأول."); return@setOnClickListener }
                val (_, err) = db.addMember(me, name.text.toString(), phone.text.toString())
                if (err != null) say(err) else render()
            }
            col.addView(add)
        }
    }

    private fun pickRole(m: BackupStore.Member) {
        val me = StoreInfo.roleOf(this)
        val labels = arrayOf(Role.MANAGER.label, Role.SUPERVISOR.label, Role.REP.label)
        Tokens.dialog(this)
            .setTitle("دور ${m.name}")
            .setItems(labels) { _, which ->
                val next = listOf(Role.MANAGER, Role.SUPERVISOR, Role.REP)[which]
                val err = db.setMemberRole(me, m.id, next)
                if (err == null) render() else say(err)
            }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun say(text: String) {
        Tokens.dialog(this).setMessage(text).setPositiveButton("تمام", null).show()
    }

    private fun title(t: String): TextView = TextView(this).apply {
        text = t; textSize = Tokens.title; setTypeface(typeface, Typeface.BOLD); setPadding(0, 18, 0, 8)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t; textSize = Tokens.small; setTextColor(Tokens.textMuted); setPadding(0, 6, 0, 6)
    }
}
