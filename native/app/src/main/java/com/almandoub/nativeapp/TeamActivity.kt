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

    /** توليد الكود شغال دلوقتي؟ — بيمنع دوسة مكررة على الزرار. */
    private var codeBusy = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **البوابة الأول**: «الفريق» ميزة مدفوعة (قرار مينا، ١ يناير ٢٠٢٧) — كانت مفتوحة
        // بالكامل هنا وفي البرنامج القديم كانت مقفولة. البوابة قبل أي قراءة من القاعدة، فالشاشة
        // ما بتلمسش البيانات أصلًا لغير المفعّل.
        // **القفل بيقول سببه** (٢ يناير ٢٠٢٧): قبل كده `finish()` كانت بتقفل الرسالة معاها،
        // فالمستخدم يدوس «الفريق والأدوار» ومفيش حاجة تفتح ومفيش تفسير.
        if (!PaidGate.check(this, PaidFeature.TEAM) { finish() }) return
        // **البوابة** (١ يناير ٢٠٢٧): الفريق والأدوار مقفولين على غير صاحب الحساب (`users`)،
        // والبلاطة كانت بتفتح من الرئيسية لأي دور.
        StoreInfo.refusalForPermission(this, "users")?.let {
            setContentView(TextView(this).apply { text = it; textSize = 16f; setPadding(24, 48, 24, 24) })
            return
        }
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
        // **الوظايف السبع** من مكان واحد (`Role.assignable`)، مش قايمة مكتوبة هنا.
        for (r in Role.assignable) {
            if (r == me) continue
            val b = Tokens.action(this, "خلّي الدور: ${r.label}")
            b.setOnClickListener { askPinThenChange(r) }
            card.addView(b)
        }
        return card
    }

    /**
     * **مين ماسك الجهاز ده** (١ يناير ٢٠٢٧) — الربط ده هو اللي بيخلي فلتر المستندات يشتغل:
     * من غيره الجهاز ما يعرفش هو مين، و`StoreInfo.canSee` بتعرض كل حاجة.
     *
     * المالك بس: لو أي حد يقدر يربط الجهاز بعضو تاني، يقدر يشوف شغل غيره.
     * والدور فوق بيفضل زي ما هو — الربط بيقول «شغل مين ده»، مش «إيه صلاحياتي».
     */
    private fun deviceMemberCard(me: Role): LinearLayout? {
        if (!capabilities(me).manageTeam) return null
        val card = Tokens.card(this)
        card.addView(title("مين ماسك الجهاز ده؟"))
        val current = StoreInfo.deviceMemberId(this)
        val members = db.members()
        val linked = members.firstOrNull { it.id == current }
        card.addView(
            small(
                when {
                    linked != null -> "الجهاز مربوط بـ: ${linked.name} (${linked.role.label}). شغله هو اللي بيتعرض."
                    members.isEmpty() -> "مفيش أعضاء لسه — ضيف عضو الأول، وبعدها اربط الجهاز بيه."
                    else -> "الجهاز مش مربوط بعضو — كل المستندات بتتعرض للكل على الجهاز ده."
                }
            )
        )
        if (linked != null) card.addView(small("دور الجهاز فوق بيفضل زي ما هو — الربط ده بيحدد شغل مين، مش صلاحياتك."))
        for (m in members) {
            if (m.id == current) continue
            card.addView(Tokens.action(this, "خلّي الجهاز: ${m.name}").apply {
                setOnClickListener {
                    StoreInfo.setDeviceMemberId(this@TeamActivity, m.id)
                    render()
                }
            })
        }
        if (current != null) {
            card.addView(Tokens.action(this, "افصل الجهاز عن العضو").apply {
                setOnClickListener {
                    StoreInfo.clearDeviceMemberId(this@TeamActivity)
                    render()
                }
            })
        }
        return card
    }

    /**
     * **نقل الملكية** (٢ يناير ٢٠٢٧): صاحب الحساب بينقلها لعضو تاني برقمه السري، وهو ينزل مدير.
     *
     * الرسايل في الكود كانت بتقول «الملكية بتتنقل من زر نقل الملكية» والزر مكانش موجود — الكارت
     * ده هو المكان اللي الرسايل بتشاور عليه. وشرط: الجهاز مربوط بعضو **مالك**، لأن الملكية صفة
     * عضو مش صفة جهاز.
     */
    private fun transferCard(me: Role): LinearLayout? {
        if (me != Role.OWNER) return null
        val card = Tokens.card(this)
        card.addView(title("نقل الملكية"))
        val currentId = StoreInfo.deviceMemberId(this)
        val members = db.members()
        val mine = members.firstOrNull { it.id == currentId }
        when {
            currentId == null || mine == null -> {
                card.addView(
                    small(
                        "اربط جهازك بعضو من نوع «مالك» الأول — من كارت «مين ماسك الجهاز ده؟» فوق. " +
                            "الملكية بتتنقل من عضو لعضو، مش من جهاز.",
                    ),
                )
            }
            mine.roleKey != Role.OWNER.key -> {
                card.addView(small("العضو المربوط على الجهاز مش مالك — الملكية بتتنقل من المالك الحالي."))
            }
            else -> {
                card.addView(
                    small("الملكية تتنقل لعضو تاني، وإنت تنزل مدير (مش هتتشال). محتاج رقم صاحب الحساب."),
                )
                for (m in members) {
                    if (m.id == currentId) continue
                    card.addView(Tokens.action(this, "خلّي ${m.name} مالك").apply {
                        setOnClickListener { askPinThenTransfer(m) }
                    })
                }
            }
        }
        return card
    }

    /** رقم صاحب الحساب قبل النقل — ولو غلط ما بيتغيّرش حاجة. */
    private fun askPinThenTransfer(target: BackupStore.Member) {
        if (!StoreInfo.hasRolePin(this)) {
            say("اعمل رقم سري الأول — من غيره مفيش نقل ملكية.")
            return
        }
        val field = Tokens.field(this, "الرقم السري").apply {
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        Tokens.dialog(this)
            .setTitle("نقل الملكية لـ${target.name}")
            .setMessage("هتبقى هي/هو مالك الشركة، وإنت تنزل مدير. محتاج رقم صاحب الحساب.")
            .setView(field)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("انقل") { _, _ ->
                val pinOk = StoreInfo.checkRolePin(this, field.text.toString())
                val error = db.transferOwnership(
                    actor = StoreInfo.roleOf(this),
                    deviceMemberId = StoreInfo.deviceMemberId(this),
                    targetMemberId = target.id,
                    pinOk = pinOk,
                )
                // **الدور اتغيّر على الجهاز**: الكاش والنطاق يتظبطوا قبل ما الشاشة ترسم تاني.
                StoreInfo.invalidateRole()
                StoreInfo.syncRepScope(this)
                if (error == null) {
                    say("الملكية بقت لـ${target.name}، وإنت بقيت مدير.")
                } else {
                    say(error)
                }
                render()
            }
            .show()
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

        // **شاشة الصلاحيات**: بمفتاح `users` — ٣٨ مفتاح × ٧ وظايف + تخصيص بالاسم.
        // (كانت `manageTeam` يعني المالك بس، والقاعدة بتسمح للمدير.)
        if (StoreInfo.can(this, "users")) {
            col.addView(Tokens.action(this, "الصلاحيات", primary = true).apply {
                setOnClickListener {
                    startActivity(android.content.Intent(this@TeamActivity, PermissionsActivity::class.java))
                }
            })
        }

        // ——— دور الجهاز: تغييره برقم سري، وصاحب الحساب بس ———
        col.addView(deviceRoleCard(me))

        // ——— مين ماسك الجهاز ده: بيقفل فلتر المستندات على شغله هو ———
        deviceMemberCard(me)?.let { col.addView(it) }

        // ——— نقل الملكية: من عضو مالك لعضو تاني، برقم صاحب الحساب ———
        transferCard(me)?.let { col.addView(it) }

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
                // **كود الدخول**: المالك بيديه للعضو، والعضو بيدخل بيه على جهازه — من غير نت.
                val codeBtn = Tokens.action(this, "").apply { text = "كود الدخول" }
                codeBtn.setOnClickListener { issueCode(m, codeBtn) }
                row.addView(codeBtn)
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

    /**
     * **كود دخول للعضو** (١ يناير ٢٠٢٧): المالك بيولّد كود ويقوله للعضو، والعضو بيدخله على جهازه
     * من شاشة «الدخول بكود العضو» — الجهاز بيربط نفسه بيه، من غير نت ولا واتساب.
     *
     * الكود بيتخزن **هاش بس** (في `BackupStore`)، فبيتعرض مرة واحدة هنا. لو ضاع، كود جديد
     * بيلغي القديم.
     */
    private fun issueCode(m: BackupStore.Member, button: Button) {
        // **بره خيط الواجهة** (١ يناير ٢٠٢٧): فحص تكرار الكود بيعمل PBKDF2-SHA256 لكل عضو
        // (١٢٠ ألف تكرار × عدد الأعضاء)، وكان بيحصل هنا على خيط الواجهة فالشاشة بتجمّد.
        // المؤشر: الزرار بيتقفل ونصّه بيقول «بيتولّد…» لحد ما الكود يجهز.
        if (codeBusy) return
        codeBusy = true
        button.isEnabled = false
        button.text = "بيتولّد…"
        MemberCodeJob.issue(db, StoreInfo.roleOf(this), m.id) { code, error ->
            codeBusy = false
            button.isEnabled = true
            button.text = "كود الدخول"
            if (error != null || code == null) {
                say(error ?: "ماقدرتش أعمل الكود")
                return@issue
            }
            // الشاشة اتقفلت والكود جاهز — ما بنفتحش نافذة على شاشة ميتة.
            if (isFinishing || isDestroyed) return@issue
            Tokens.dialog(this)
                .setTitle("كود دخول ${m.name}")
                .setMessage(
                    "الكود: $code\n\n" +
                        "قوله للعضو مرة واحدة. لو ضاع، اعمل كود جديد والقديم بيبطل.\n" +
                        "بيدخل بيه من شاشة «الدخول بكود العضو» — من غير نت.",
                )
                .setPositiveButton("تمام", null)
                .show()
        }
    }

    private fun pickRole(m: BackupStore.Member) {
        val me = StoreInfo.roleOf(this)
        // **الوظائف من جدول `roles`** (قرار مينا ١ يناير): الأساسية واللي المالك عملها.
        // صاحب الحساب مش في القايمة — ملكيته بتتنقل من زرار تاني.
        val options = try { db.roles().filter { it.key != Role.OWNER.key } } catch (e: Throwable) { emptyList() }
        if (options.isEmpty()) { say("مفيش وظائف متاحة."); return }
        val labels = options.map { it.name }.toTypedArray()
        Tokens.dialog(this)
            .setTitle("وظيفة ${m.name}")
            .setItems(labels) { _, which ->
                val next = options[which].key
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
