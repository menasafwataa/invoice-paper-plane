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

    private fun render() {
        col.removeAllViews()
        val me = StoreInfo.roleOf(this)
        col.addView(title("الفريق"))
        col.addView(small("دورك: ${me.label}. ${if (me == Role.OWNER) "أنت اللي بتضيف وتغيّر الأدوار." else "تغيير الأدوار لصاحب الحساب بس."}"))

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
            val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            val roleBtn = Tokens.action(this, "").apply { text = "تغيير الدور" }
            roleBtn.setOnClickListener { pickRole(m) }
            val lockBtn = Tokens.action(this, "").apply { text = if (m.locked) "فتح" else "قفل" }
            lockBtn.setOnClickListener { db.setMemberLocked(m.id, !m.locked); render() }
            val delBtn = Tokens.action(this, "").apply { text = "حذف" }
            delBtn.setOnClickListener {
                val err = db.removeMember(me, m.id, isSelf = false)
                if (err == null) render() else say(err)
            }
            actions.addView(roleBtn); actions.addView(lockBtn); actions.addView(delBtn)
            row.addView(actions)
            col.addView(row)
        }

        if (me == Role.OWNER) {
            col.addView(title("إضافة عضو"))
            val name = Tokens.field(this).apply { hint = "الاسم"; textSize = 16f }
            val phone = Tokens.field(this).apply { hint = "الموبايل"; textSize = 16f }
            col.addView(name); col.addView(phone)
            val add = Tokens.action(this, "").apply { text = "أضف مندوب" }
            add.setOnClickListener {
                if (name.text.isBlank()) { say("اكتب اسم العضو الأول."); return@setOnClickListener }
                db.saveMember(name.text.toString(), phone.text.toString(), Role.REP)
                render()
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
