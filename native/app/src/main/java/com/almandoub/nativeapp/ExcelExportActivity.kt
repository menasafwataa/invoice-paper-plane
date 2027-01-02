package com.almandoub.nativeapp

import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.io.File

/**
 * **تصدير Excel** — ميزة مدفوعة (زي القديم: Excel مدفوع، والطباعة وPDF مجانية).
 *
 * الزرار بيبان لكل الناس، واللي مش مفعّل بيدوس فيطلع له «الميزة دي في النسخة المدفوعة» —
 * مش بيختفي، عشان يعرف إنها موجودة ويقدر يفعّلها.
 *
 * الملف xlsx حقيقي بيتبني في `core/Excel.kt` من نفس جداول التقارير، وبيتشارك من شاشة
 * المشاركة العادية (واتساب · درايف · إيميل).
 */
class ExcelExportActivity : ChildActivity() {

    private var from: String = ""
    private var to: String = ""
    private var pending: File? = null

    private val SAVE_REQUEST = 4711

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **بوابة الدور على الشاشة نفسها** (٢ يناير ٢٠٢٧): مش على الزرار — فأي Intent من أي
        // مكان بيتقفل، مش بس اللي من القايمة.
        // التصدير الكامل = بيانات خارجة، فبيتبع مفتاح النسخة الاحتياطية مش التقارير —
        // **أو وظيفة محاسب/مراجع**: شغلهم التقارير، وما ينفعش يتقفل عليهم التصدير (مراجعة ٨٦).
        // المشرف والمندوب: التقارير على الشاشة متاحة لهم، والملف لأ.
        if (!StoreInfo.canExportExcel(this)) {
            android.widget.Toast.makeText(this, "التصدير للمالك والمدير والمحاسب", android.widget.Toast.LENGTH_SHORT).show()
            finish()
            return
        }
        from = intent.getStringExtra("from") ?: "2000-01-01"
        to = intent.getStringExtra("to") ?: "2100-01-01"
        try {
            build()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun build() {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(16), dp(16), dp(40))
        }
        val scroll = ScrollView(this)
        scroll.addView(col)

        col.addView(Tokens.numberView(this, "تصدير Excel", Tokens.title).apply { setPadding(0, 0, 0, 6) })
        col.addView(Tokens.captionView(this, "الفترة: " + Period.custom(from, to).label).apply {
            setPadding(0, 0, 0, 12)
        })
        // الزرار بيبان لكل الناس، والسبب مكتوب جنبه لو مش متاح — مش بيتخبّى.
        // **ونفس ترتيب البوابة الحقيقية** (١ يناير ٢٠٢٧): فحص «النسخة أصلية» الأول، زي
        // `PaidGate.check` — عشان الكلام المعروض ما يناقضش القرار اللي بيتاخد عند الضغط.
        val integrity = AppIntegrity.state(this)
        val blocked = if (!Integrity.allowsPaid(integrity)) {
            AppIntegrity.message(integrity) ?: "النسخة مش أصلية — تصدير Excel مقفول."
        } else {
            PaidFeatures.blocked(
                PaidFeature.EXCEL,
                StoreInfo.isPaid(this),
                StoreInfo.can(this, PaidFeature.EXCEL.permission),
            )
        }
        if (blocked != null) {
            col.addView(Tokens.captionView(this, blocked).apply { setPadding(0, 0, 0, 12) })
        }

        // **`party_balances`** (عيب ٢٦): كشف الحساب وقايمة اللي عليهم فلوس بيخرّجوا أرصدة —
        // تصريح Excel المدفوع مش إذن بعرض أرصدة العملاء.
        val mayBalances = StoreInfo.can(this, "party_balances")
        for (kind in Excel.Kind.values()) {
            val needsBalances = kind == Excel.Kind.STATEMENT || kind == Excel.Kind.DEBTORS
            val locked = needsBalances && !mayBalances
            val b = Tokens.action(this, kind.title + " — " + kind.note + (if (locked) " · مقفول لدورك" else ""))
            b.setOnClickListener {
                if (locked) {
                    Tokens.dialog(this)
                        .setTitle("مقفولة لدورك")
                        .setMessage("أرصدة العملاء مقفولة لدورك — صاحب الحساب يفتحها من شاشة الصلاحيات.")
                        .setNegativeButton("تمام", null)
                        .show()
                    return@setOnClickListener
                }
                export(kind)
            }
            col.addView(b, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                setMargins(0, dp(4), 0, dp(4))
            })
        }
        col.addView(
            Tokens.captionView(
                this,
                "الملف بيتفتح في Excel وGoogle Sheets، والأرقام فيه أرقام — تتجمع وتترتب زي ما تحب.",
            ).apply { setPadding(0, dp(12), 0, 0) },
        )
        setContentView(scroll)
    }

    /** البوابة: مش مفعّل يبقى رسالة تفعيل. مفعّل يبقى الملف بيتكتب وبيتشارك. */
    private fun export(kind: Excel.Kind) {
        // **بوابة واحدة**: الميزة مدفوعة، والقرار في `PaidFeatures` مش هنا، والتصريح لازم يوصل
        // للـcore — من غيره `Excel.file` بترفض تبني الملف أصلًا.
        val grant = PaidGate.grant(this, PaidFeature.EXCEL) ?: return
        // ملف الأرباح محتاج تصريح الأرباح كمان (تصدير Excel لوحده ما بيفتحش أرقام الأرباح).
        val profitGrant = if (kind == Excel.Kind.PROFIT) {
            PaidGate.grant(this, PaidFeature.PROFIT) ?: return
        } else {
            null
        }
        if (kind == Excel.Kind.STATEMENT) {
            pickParty { partyId -> runExport(kind, partyId, grant, profitGrant) }
            return
        }
        runExport(kind, null, grant, profitGrant)
    }

    private fun runExport(
        kind: Excel.Kind,
        partyId: String?,
        grant: PaidEntitlement,
        profitGrant: PaidEntitlement?,
    ) {
        Thread {
            val result = try {
                val db = AndroidDb.get(this)
                val file = Excel.file(
                    db, kind, from, to, partyId,
                    grant = grant, profitGrant = profitGrant,
                    balancesGrant = StoreInfo.can(this, "party_balances"),
                )
                val dir = File(cacheDir, "excel")
                dir.mkdirs()
                val out = File(dir, file.name)
                out.writeBytes(file.bytes)
                out
            } catch (e: Throwable) {
                runOnUiThread {
                    Tokens.dialog(this).setMessage("مش قادر يعمل الملف: ${e.message}")
                        .setPositiveButton("تمام", null).show()
                }
                return@Thread
            }
            runOnUiThread { save(result) }
        }.start()
    }

    /**
     * **حفظ الملف في المكان اللي يختاره المستخدم** (Downloads · Drive · واتساب) من شاشة النظام —
     * من غير صلاحيات تخزين ومن غير أي مكتبة زيادة.
     */
    private fun save(file: File) {
        pending = file
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            putExtra(Intent.EXTRA_TITLE, file.name)
        }
        startActivityForResult(intent, SAVE_REQUEST)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != SAVE_REQUEST) return
        val file = pending
        if (resultCode != RESULT_OK) {
            // **المستخدم لغى نافذة الحفظ** (١ يناير ٢٠٢٧): الملف كان هيقعد في الكاش للأبد —
            // وفيه أسماء العملاء وأرصدتهم. بيتمسح هنا وفي التنظيف الدوري كمان.
            try { file?.delete() } catch (ignored: Throwable) {}
            try { file?.parentFile?.delete() } catch (ignored: Throwable) {}
            pending = null
            return
        }
        val uri = data?.data ?: return
        if (file == null) return
        Thread {
            val ok = try {
                contentResolver.openOutputStream(uri)?.use { out -> file.inputStream().use { it.copyTo(out) } }
                true
            } catch (e: Throwable) {
                false
            }
            if (ok) {
                // **ملف Excel ما يفضلش في الكاش** (١ يناير ٢٠٢٧): فيه أسماء العملاء وأرصدتهم.
                try { file.delete() } catch (ignored: Throwable) {}
                try { file.parentFile?.delete() } catch (ignored: Throwable) {}
            }
            runOnUiThread {
                Tokens.dialog(this)
                    .setMessage(if (ok) "الملف اتحفظ." else "مش قادر يحفظ الملف.")
                    .setPositiveButton("تمام", null)
                    .show()
            }
        }.start()
    }

    /** كشف الحساب محتاج طرف — بنختار من العملاء والموردين. */
    private fun pickParty(onPick: (String) -> Unit) {
        val names = ArrayList<Pair<String, String>>()
        try {
            val db = AndroidDb.get(this)
            for (p in db.partiesPage(0, 300, "customer")) names.add(p.id to "عميل · " + p.name)
            for (p in db.partiesPage(0, 300, "supplier")) names.add(p.id to "مورد · " + p.name)
        } catch (e: Throwable) {
            return
        }
        if (names.isEmpty()) return
        val labels = names.map { it.second }.toTypedArray()
        Tokens.dialog(this)
            .setTitle("كشف حساب مين؟")
            .setItems(labels) { _, which -> onPick(names[which].first) }
            .setNegativeButton("إلغاء", null)
            .show()
    }
}
