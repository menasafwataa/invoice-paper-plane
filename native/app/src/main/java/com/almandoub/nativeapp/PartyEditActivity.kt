package com.almandoub.nativeapp

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** **إضافة أو تعديل عميل/مورد**: الاسم والتليفون والرصيد الافتتاحي، وحذف لو مفيش عليه حاجة. */
class PartyEditActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private var partyId: String? = null
    private var kind = "customer"
    private lateinit var name: EditText
    private lateinit var phone: EditText
    private lateinit var opening: EditText
    private lateinit var kindRow: LinearLayout
    private var saving = false
    private val newId = java.util.UUID.randomUUID().toString()

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        db = AndroidDb.get(this)
        partyId = intent.getStringExtra("id")
        kind = intent.getStringExtra("kind") ?: "customer"
        buildUi()
        partyId?.let { load(it) }
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(16), dp(16), dp(16))
        }
        root.addView(TextView(this).apply {
            text = if (partyId == null) "طرف جديد" else "تعديل طرف"
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setPadding(0, 0, 0, dp(8))
        })

        kindRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for ((key, label) in listOf("customer" to "عميل", "supplier" to "مورد")) {
            kindRow.addView(Tokens.action(this, "").apply {
                text = label
                textSize = 13f
                setOnClickListener { kind = key; paint() }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        root.addView(kindRow)

        root.addView(TextView(this).apply { text = "الاسم"; textSize = 13f; setPadding(0, dp(8), 0, 0) })
        name = Tokens.field(this).apply { textSize = 16f }
        root.addView(name)
        root.addView(TextView(this).apply { text = "التليفون (اختياري)"; textSize = 13f; setPadding(0, dp(8), 0, 0) })
        phone = Tokens.field(this).apply { textSize = 14f; inputType = InputType.TYPE_CLASS_PHONE }
        root.addView(phone)
        root.addView(TextView(this).apply {
            text = "الرصيد الافتتاحي (سيبه ٠ لو مفيش)"
            textSize = 13f
            setPadding(0, dp(8), 0, 0)
        })
        opening = Tokens.field(this).apply {
            hint = "الرصيد الافتتاحي"
            textSize = 14f
            setText("0")
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or InputType.TYPE_NUMBER_FLAG_SIGNED
        }
        root.addView(opening)

        root.addView(Tokens.action(this, "احفظ", primary = true).apply { setOnClickListener { save() } })
        if (partyId != null && StoreInfo.canDelete(this)) {
            root.addView(Tokens.action(this, "").apply {
                text = "احذف الطرف"
                setOnClickListener { confirmDelete() }
            })
        }
        setContentView(ScrollView(this).apply { addView(root) })
        paint()
    }

    private fun paint() {
        for (i in 0 until kindRow.childCount) {
            (kindRow.getChildAt(i) as Button).alpha = if (i == (if (kind == "customer") 0 else 1)) 1f else 0.55f
        }
    }

    private fun load(id: String) {
        // **قراءة واحدة بالمعرّف**: قبل كده كان بيحمّل ١٠٠ ألف طرف في الرام عشان يلاقي واحد.
        val row = db.partyById(id)
            ?: db.partiesPage(0, 20, if (kind == "customer") "supplier" else "customer", null).firstOrNull { it.id == id }
            ?: return
        kind = row.kind
        name.setText(row.name)
        phone.setText(row.phone ?: "")
        opening.setText(Tokens.editNumber(row.opening))
        paint()
    }

    private fun draft() = BackupStore.PartyDraft(
        kind = kind,
        name = name.text.toString().trim(),
        phone = phone.text.toString().trim().ifEmpty { null },
        openingBalance = Tokens.parseNumber(opening.text) ?: 0.0,
    )

    private fun save() {
        if (saving) return
        val d = draft()
        if (d.name.isEmpty()) {
            Tokens.dialog(this).setMessage("اكتب اسم الطرف").setPositiveButton("تمام", null).show()
            return
        }
        saving = true
        val id = partyId
        Thread {
            val error = try {
                if (id == null) db.saveParty(d, newId) else db.updateParty(id, d)
                null
            } catch (e: Throwable) {
                e
            }
            runOnUiThread {
                saving = false
                if (error == null) finish() else Tokens.dialog(this)
                    .setMessage("ماحفظتش: ${error.message}").setPositiveButton("تمام", null).show()
            }
        }.start()
    }

    private fun confirmDelete() {
        val id = partyId ?: return
        val refusal = db.deleteParty(id)
        if (refusal != null) {
            Tokens.dialog(this).setMessage(refusal).setPositiveButton("تمام", null).show()
            return
        }
        Tokens.dialog(this).setMessage("اتشال الطرف. تمام؟").setPositiveButton("تمام", null).show()
        finish()
    }
}
