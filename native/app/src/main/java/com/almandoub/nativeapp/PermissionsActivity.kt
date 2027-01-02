package com.almandoub.nativeapp

import android.graphics.Typeface
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **شاشة الصلاحيات** (١ يناير ٢٠٢٧) — من طلب مينا: «كل وظيفة المالك يحدد صلاحياتها، أو ممكن
 * بالاسم — كل اسم يتضاف المالك يحدد صلاحياته».
 *
 * - **بالوظيفة**: افتراضي كل وظيفة من الوظايف السبعة (٣٨ مفتاح × ٧).
 * - **بالاسم**: تخصيص لعضو بعينه، **بيغلب** وظيفته (زي `allowedFor` بالحرف).
 *
 * الشاشة مالهاش قرار من عندها: كل سؤال بيروح لـ`Roles.kt` (`allowedFor` / `permissionDefault`)،
 * وكل تغيير بيتحفظ صف واحد في القاعدة (`db.setPermission`). الصفوف المحفوظة بتغلب المصفوفة،
 * و«رجّع للافتراضي» بيمسح الصف.
 *
 * **محتاجة `BackupStore.permissionRows()` و`setPermission(...)`** — الجدول بيتصدّر مع النسخة
 * الاحتياطية، فما ينفعش يتكتب من هنا.
 */
class PermissionsActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var col: LinearLayout

    /** `role` أو `user` — بنعدّل في مين. */
    private var scope = "role"
    /** فاضي = قايمة الوظايف/الأعضاء · مش فاضي = مفاتيح اللي اتفتح (مفتاح الوظيفة أو معرّف العضو). */
    private var ref = ""
    private var refTitle = ""

    private var rows: PermissionRows = PermissionRows()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **البوابة في `onCreate` مش على الزرار** (٢ يناير ٢٠٢٧): الشاشة دي كانت بتتفتح من أي
        // Intent مباشر، والفحص اللي جوه `render` كلام على شاشة مفتوحة أصلًا.
        if (StoreInfo.blocked(this, "users", "الصلاحيات")) return
        // **ومالك أو مدير بس** (قرار ٢ يناير ٢٠٢٧): شاشة بتفتح وبعدها ترفض الحفظ فخّ — المستخدم
        // يشتغل ويضيّع شغله في الآخر. القاعدة نفسها بترفض أي حد تاني (`setPermission` · `addRole`
        // · `removeRole` كلهم `manageCompany`)، فالبوابة تقول السبب من الأول.
        if (!capabilities(StoreInfo.roleOf(this)).manageCompany) {
            android.widget.Toast.makeText(
                this, "الصلاحيات لصاحب الحساب والمدير بس", android.widget.Toast.LENGTH_SHORT,
            ).show()
            finish()
            return
        }
        try {
            buildUi()
        } catch (e: Throwable) {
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
        col.addView(title("الصلاحيات"))

        // **المفتاح `users` مش `manageTeam`** (٢ يناير ٢٠٢٧): القاعدة نفسها بتسمح للمدير
        // (`setPermission` · `addRole` · `removeRole` كلهم `manageCompany`)، لكن الشاشة كانت
        // بتقفل عليه، فـ«المدير يضيف مسمى وظيفة» كانت مستحيلة من الشاشة.
        if (!StoreInfo.can(this, "users") || !capabilities(me).manageCompany) {
            col.addView(small("شاشة الصلاحيات لصاحب الحساب والمدير بس — كل واحد بيشتغل باللي اتحدد لوظيفته."))
            return
        }

        rows = try {
            db.permissionRows()
        } catch (e: Throwable) {
            PermissionRows()
        }

        if (ref.isNotEmpty()) {
            renderKeys()
            return
        }

        col.addView(small("كل مفتاح بيتحدد لكل وظيفة، ولكل شخص بالاسم. اللي بتغيّره هنا بيسري على طول."))

        val tabs = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, 10, 0, 10) }
        for ((key, label) in listOf("role" to "بالوظيفة", "user" to "بالاسم")) {
            tabs.addView(Tokens.action(this, label, primary = scope == key).apply {
                setOnClickListener { scope = key; ref = ""; render() }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        col.addView(tabs)

        if (scope == "role") {
            col.addView(small("الوظايف من جدول `roles`: الثمانية الأساسية + اللي المالك عمله. المالك فوقهم كلهم."))
            // **ضيف وظيفة** (قرار مينا ١ يناير ٢٠٢٧): «المدير ممكن يضيف مسمى وظيفة تاني جديد».
            // الوظيفة الجديدة بتبدأ كله مقفول، والشاشة بتفتح مفاتيحها على طول.
            col.addView(Tokens.action(this, "+ ضيف وظيفة", primary = true).apply {
                setOnClickListener { askNewRole() }
            })
            // **من القاعدة مش من الـenum**: الوظيفة اللي المالك بيعملها لازم تظهر هنا.
            val all = try { db.roles() } catch (e: Throwable) { emptyList() }
            for (r in all.filter { it.key != Role.OWNER.key }) {
                val person = Person("role-${r.key}", r.name, Role.of(r.key), r.key)
                val card = rowCard(r.name, openSummary(person)) {
                    ref = r.key
                    refTitle = r.name
                    render()
                }
                // الأساسية ما بتتشالش — والحذف بيسأل الأول وبيقول السبب لو فيه أعضاء عليها.
                if (!r.builtIn) {
                    card.addView(Tokens.action(this, "احذف الوظيفة").apply {
                        setOnClickListener { askRemoveRole(r) }
                    })
                }
                col.addView(card)
            }
        } else {
            val members = try {
                db.members()
            } catch (e: Throwable) {
                emptyList()
            }
            if (members.isEmpty()) col.addView(small("مفيش أعضاء لسه — ضيفهم من شاشة الفريق الأول."))
            for (m in members) {
                val person = Person(m.id, m.name, m.role, m.roleKey)
                col.addView(
                    rowCard("${m.name} · ${m.role.label}", openSummary(person)) {
                        ref = m.id
                        refTitle = m.name
                        render()
                    }
                )
            }
        }
    }

    /** **مفاتيح اللي اتفتح**: كل مفتاح وسطر بيقول حالته ومن فين جت. */
    private fun renderKeys() {
        val person: Person? = if (scope == "role") {
            val role = Role.of(ref)
            Person("role-${role.key}", refTitle, role, ref)
        } else {
            val member = try {
                db.members()
            } catch (e: Throwable) {
                emptyList()
            }.firstOrNull { it.id == ref }
            member?.let { Person(it.id, it.name, it.role, it.roleKey) }
        }

        col.addView(Tokens.action(this, "رجوع").apply {
            setOnClickListener { ref = ""; render() }
        })
        if (person == null) {
            col.addView(small("مش لاقي صاحب الصلاحيات دي."))
            return
        }
        col.addView(title(refTitle))
        col.addView(
            small(
                if (scope == "role")
                    "ده افتراضي الوظيفة. اللي تحت في السلسلة (مشرف · مندوب) ما بياخدش أكتر من اللي فوقه."
                else
                    "اللي بتختاره هنا بيغلب وظيفته — و«زي وظيفته» بيمشي على افتراضي الوظيفة."
            )
        )

        for (k in PERMISSION_KEYS) {
            val allowed = allowedFor(rows, person, k.key)
            // **الوظيفة المخصّصة بتحكم بمفتاحها** — `person.role` بيرجّع «مندوب» لأي مفتاح جديد،
            // فالسطر كان بيقول «مقفول — اللي فوقه مقفول» وهو مش كده.
            val blocked = scope == "role" && blockedByChainKey(rows, person.roleKey, k.key)
            val overridden = scope == "user" && rows.users.containsKey("${person.userId}:${k.key}")
            val card = Tokens.card(this)
            card.addView(TextView(this).apply {
                text = k.label
                textSize = Tokens.body
                setTypeface(typeface, if (allowed) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(if (allowed) Tokens.textPrimary else Tokens.textMuted)
            })
            card.addView(
                small(
                    when {
                        overridden && allowed -> "مفتوح له بالاسم"
                        overridden -> "مقفول عليه بالاسم"
                        allowed -> "مفتوح"
                        blocked -> "مقفول — اللي فوقه في السلسلة مقفول"
                        else -> "مقفول"
                    }
                )
            )
            card.setOnClickListener { ask(k) }
            col.addView(card, cardParams())
        }
    }

    /** **وظيفة جديدة**: اسم، وبعدها الشاشة بتفتح مفاتيحها — وكلها مقفولة لحد ما المالك يفتح. */
    private fun askNewRole() {
        val field = Tokens.field(this).apply { hint = "اسم الوظيفة"; textSize = 16f }
        Tokens.dialog(this)
            .setTitle("وظيفة جديدة")
            .setMessage("هتبدأ كله مقفول — بعد ما تضيفها تفتح لها اللي انت عايزه من المفاتيح.")
            .setView(field)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("ضيف") { _, _ ->
                val name = field.text.toString().trim()
                val (error, key) = try {
                    db.addRole(StoreInfo.roleOf(this), name, emptyMap())
                } catch (e: Throwable) {
                    (e.message ?: "ماحفظتش") to null
                }
                if (error != null) say(error)
                if (key != null) {
                    ref = key
                    refTitle = name
                    render()
                }
            }
            .show()
    }

    /** **حذف وظيفة عملها المالك**: بيسأل، ولو عليها أعضاء بيرفض ويقول العدد. */
    private fun askRemoveRole(role: RoleInfo) {
        Tokens.dialog(this)
            .setMessage("هتتشال الوظيفة «${role.name}» وصلاحياتها. متأكد؟")
            .setNegativeButton("رجوع", null)
            .setPositiveButton("احذف") { _, _ ->
                val error = try {
                    db.removeRole(StoreInfo.roleOf(this), role.key)
                } catch (e: Throwable) {
                    e.message ?: "ماحذفتش"
                }
                if (error != null) say(error) else render()
            }
            .show()
    }

    /** **تغيير مفتاح واحد**: افتح · اقفل · رجّع للافتراضي (أو «زي وظيفته» للشخص). */
    private fun ask(key: PermissionKey) {
        val options = if (scope == "role") {
            arrayOf("افتح للوظيفة", "اقفل على الوظيفة", "رجّع للافتراضي")
        } else {
            arrayOf("افتح له بالاسم", "اقفل عليه بالاسم", "زي وظيفته")
        }
        Tokens.dialog(this)
            .setTitle(key.label)
            .setItems(options) { _, which ->
                val allowed: Boolean? = when (which) {
                    0 -> true
                    1 -> false
                    else -> null
                }
                val error = try {
                    db.setPermission(StoreInfo.roleOf(this), scope, ref, key.key, allowed)
                } catch (e: Throwable) {
                    e.message ?: "ماحفظتش"
                }
                if (error != null) say(error)
                // **الصلاحية اتغيّرت ⇒ كاش الصلاحيات يتفضّى** قبل ما الشاشة ترسم من جديد.
                StoreInfo.invalidateRole()
                render()
            }
            .show()
    }

    /** «١٤ من ٣٨ مفتوح» — المالك يشوف حجم الصلاحية قبل ما يفتحها. */
    private fun openSummary(person: Person): String {
        val open = PERMISSION_KEYS.count { allowedFor(rows, person, it.key) }
        return "$open من ${PERMISSION_KEYS.size} مفتوح"
    }

    private fun rowCard(heading: String, subtitle: String, onClick: () -> Unit): LinearLayout {
        val card = Tokens.card(this)
        card.addView(TextView(this).apply {
            text = heading
            textSize = Tokens.body
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Tokens.textPrimary)
        })
        card.addView(small(subtitle))
        card.setOnClickListener { onClick() }
        card.layoutParams = cardParams()
        return card
    }

    private fun cardParams(): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            .apply { setMargins(0, 0, 0, (8 * resources.displayMetrics.density).toInt()) }

    private fun say(text: String) {
        Tokens.dialog(this).setMessage(text).setPositiveButton("تمام", null).show()
    }

    private fun title(t: String): TextView = TextView(this).apply {
        text = t
        textSize = Tokens.title
        setTypeface(typeface, Typeface.BOLD)
        setPadding(0, 18, 0, 8)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t
        textSize = Tokens.small
        setTextColor(Tokens.textMuted)
        setPadding(0, 6, 0, 6)
    }
}
