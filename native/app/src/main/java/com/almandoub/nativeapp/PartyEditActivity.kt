package com.almandoub.nativeapp

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.ContactsContract
import android.provider.Settings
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
    /** **الرصيد الافتتاحي مقفول؟** — بيتفتح لصاحب الحساب والمدير بس (مفتاح `party_opening_balance`). */
    private var openingLocked = false
    /** الرصيد الافتتاحي المخزّن — هو اللي بيتحفظ لو الخانة مقفولة، عشان الحفظ ما يصفّرش الرصيد. */
    private var openingBefore = 0.0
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
        val phoneRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        phoneRow.addView(phone, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        phoneRow.addView(Tokens.action(this, "جهات الاتصال").apply {
            textSize = 11f
            contentDescription = "اختيار من جهات الاتصال"
            tag = "partyContactPicker"
            // **أيقونة من ستايل التطبيق**: `android.R.drawable.ic_menu_myplaces` أيقونة النظام
            // الملوّنة القديمة — كانت الوحيدة في البرنامج اللي مش من `ic_*` بتاعتنا.
            val contactIcon = getDrawable(R.drawable.ic_contacts)?.mutate()
            contactIcon?.setBounds(0, 0, dp(16), dp(16))
            contactIcon?.setTint(Tokens.accentDark)
            setCompoundDrawables(contactIcon, null, null, null)
            compoundDrawablePadding = dp(4)
            setOnClickListener { requestContactPermission() }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(phoneRow)
        // **الرصيد الافتتاحي بيحرّك فلوس الطرف من غير فاتورة ولا سند** — أخطر باب في الحساب،
        // فمقفول على صاحب الحساب والمدير (١ يناير ٢٠٢٧). قبل كده أي دور كان بيعدّله بلا فحص.
        openingLocked = !StoreInfo.canEditOpeningBalance(this)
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
            isEnabled = !openingLocked
        }
        root.addView(opening)
        if (openingLocked) {
            root.addView(TextView(this).apply {
                text = StoreInfo.refusalFor(this@PartyEditActivity, DocAction.PARTY_OPENING)
                    ?: "الرصيد الافتتاحي لصاحب الحساب والمدير بس."
                textSize = 13f
                setTextColor(Tokens.textMuted)
                setPadding(0, dp(6), 0, 0)
            })
        }

        root.addView(Tokens.action(this, "احفظ", primary = true).apply { setOnClickListener { save() } })
        // **صور الطرف** (١ يناير ٢٠٢٧): صور المستندات بتشتغل بأي معرّف.
        if (partyId != null) {
            root.addView(Tokens.action(this, "").apply {
                text = "صور الطرف"
                setOnClickListener {
                    startActivity(
                        android.content.Intent(this@PartyEditActivity, PhotosActivity::class.java)
                            .putExtra(PhotosActivity.EXTRA_DOC_ID, partyId)
                            .putExtra(PhotosActivity.EXTRA_TITLE, "صور الطرف"),
                    )
                }
            })
        }
        // **`party_delete`**: حذف طرف مفتاح لوحده — مش مفتاح تعديل الفواتير.
        if (partyId != null && StoreInfo.can(this, "party_delete")) {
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
        phone.setText(PhoneNumbers.normalize(row.phone))
        openingBefore = row.opening
        opening.setText(Tokens.editNumber(row.opening))
        paint()
    }

    private fun draft() = BackupStore.PartyDraft(
        kind = kind,
        name = name.text.toString().trim(),
        phone = PhoneNumbers.normalize(phone.text.toString()).ifEmpty { null },
        // **المقفول بيتحفظ بقيمته المخزّنة** — مش صفر: الخانة المعطّلة ما تصفّرش رصيد الطرف.
        openingBalance = if (openingLocked) openingBefore else (Tokens.parseNumber(opening.text) ?: 0.0),
    )

    private fun save() {
        if (saving) return
        // **فحص تاني عند الحفظ**: الخانة مقفولة في الشاشة، ولو حد فتحها، الرصيد ما بيتغيّرش من غير مفتاحه.
        if (openingLocked) {
            val asked = Tokens.parseNumber(opening.text) ?: 0.0
            if (Math.abs(asked - openingBefore) > 0.004) {
                Tokens.dialog(this)
                    .setMessage(
                        StoreInfo.refusalFor(this, DocAction.PARTY_OPENING)
                            ?: "الرصيد الافتتاحي لصاحب الحساب والمدير بس."
                    )
                    .setPositiveButton("تمام", null).show()
                return
            }
        }
        val d = draft()
        if (d.name.isEmpty()) {
            Tokens.dialog(this).setMessage("اكتب اسم الطرف").setPositiveButton("تمام", null).show()
            return
        }
        saving = true
        val currentId = partyId
        Thread {
            val duplicate = try {
                db.otherPartyNameWithPhone(d.phone, currentId)
            } catch (_: Throwable) {
                null
            }
            runOnUiThread {
                if (duplicate != null) {
                    Tokens.dialog(this)
                        .setTitle("تنبيه")
                        .setMessage("الرقم ده متسجل عند: $duplicate")
                        .setPositiveButton("حفظ برضه") { _, _ -> persist(d) }
                        .setNegativeButton("رجوع") { _, _ -> saving = false }
                        .setOnCancelListener { saving = false }
                        .show()
                } else {
                    persist(d)
                }
            }
        }.start()
    }

    private fun persist(d: BackupStore.PartyDraft) {
        val id = partyId
        Thread {
            val error = try {
                // نتيجة التعديل بتتحفظ: `updateParty` بترجّع false لو الطرف اتشال — والحفظ
                // اللي ماحصلش مش بيتسجل في سجل النشاط.
                val saved = if (id == null) {
                    db.saveParty(d, newId)
                    true
                } else {
                    db.updateParty(id, d)
                }
                // **كل سطور السجل بعد نجاح الحفظ بس** — من غير استثناء واحد (قرار الوالد،
                // ٢ يناير ٢٠٢٧): سطر رصيد افتتاحي على تعديل فشل = بيان غلط في سجل حد.
                if (saved) {
                    // **السجل بالفرق**: الرصيد الافتتاحي بيتغيّر من غير فاتورة ولا سند، فلازم يبان
                    // مين غيّره ومن كام لكام — `updateParty` نفسه ما بيسجّلش أي سطر.
                    val before = if (id == null) 0.0 else openingBefore
                    if (Math.abs(d.openingBalance - before) > 0.004) {
                        PartyOpeningLog.record(
                            db,
                            id ?: newId,
                            before = if (id == null) null else before,
                            after = d.openingBalance,
                            action = if (id == null) "إنشاء" else "تعديل",
                        )
                    }
                    // **سطر واحد في سجل النشاط بعد نجاح الحفظ بس** — الإنشاء والتعديل.
                    try {
                        ActivityLogWrite.record(
                            db,
                            id ?: newId,
                            ActivityLogWrite.DOC_PARTY,
                            if (id == null) "إنشاء" else "تعديل",
                            (if (d.kind == "supplier") "مورد · " else "عميل · ") + d.name,
                            if (id == null) "" else "الرصيد الافتتاحي " + Tokens.money(d.openingBalance),
                        )
                    } catch (ignored: Throwable) {}
                }
                null
            } catch (e: Throwable) {
                e
            }
            runOnUiThread {
                saving = false
                if (error == null) {
                    // **معرّف الطرف المحفوظ بيرجع للقايمة** (٢ يناير ٢٠٢٧): الطرف الجديد رصيده
                    // صفر، والقايمة بتحتاج تعرف مين الجديد عشان تبيّنه وتنزل عليه — قبل كده
                    // كانت بترجع من غير أي نتيجة فالصف الجديد يفضل مخفي.
                    setResult(
                        RESULT_OK,
                        android.content.Intent().putExtra(EXTRA_SAVED_PARTY_ID, id ?: newId),
                    )
                    // **إعلان التخطي** بعد ما الحفظ نجح (المجانية بس) — وبعدين الشاشة بتقفل.
                    AdsInterstitial.afterSave(this, adsScreen) { finish() }
                } else {
                    Tokens.dialog(this)
                        .setMessage("ماحفظتش: ${error.message}").setPositiveButton("تمام", null).show()
                }
            }
        }.start()
    }

    private fun requestContactPermission() {
        if (checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED) {
            openSystemContactPicker()
        } else {
            requestPermissions(arrayOf(Manifest.permission.READ_CONTACTS), REQUEST_READ_CONTACTS)
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQUEST_READ_CONTACTS) return
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            openSystemContactPicker()
        } else {
            AlertDialog.Builder(this)
                .setTitle("إذن جهات الاتصال")
                .setMessage("مافيش إذن لقراءة جهات الاتصال. تقدر تكتبه يدويًا، أو تفتح الإعدادات وتفعّل الإذن.")
                .setPositiveButton("فتح الإعدادات") { _, _ ->
                    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                }
                .setNegativeButton("إدخال يدوي", null)
                .show()
        }
    }

    private fun openSystemContactPicker() {
        val picker = Intent(Intent.ACTION_PICK, ContactsContract.Contacts.CONTENT_URI)
        try {
            startActivityForResult(picker, PICK_CONTACT)
        } catch (_: ActivityNotFoundException) {
            Tokens.dialog(this).setMessage("مش قادر أفتح جهات الاتصال. اكتب الرقم يدويًا.")
                .setPositiveButton("تمام", null).show()
        }
    }

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != PICK_CONTACT || resultCode != Activity.RESULT_OK) return
        val uri = data?.data ?: return
        var contactId: String? = null
        var contactName = ""
        contentResolver.query(
            uri,
            arrayOf(ContactsContract.Contacts._ID, ContactsContract.Contacts.DISPLAY_NAME),
            null,
            null,
            null,
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                contactId = cursor.getString(0)
                contactName = cursor.getString(1).orEmpty()
            }
        }
        val id = contactId
        if (id == null) {
            Tokens.dialog(this).setMessage("ماقدرتش أقرأ جهة الاتصال. اكتب البيانات يدويًا.")
                .setPositiveButton("تمام", null).show()
            return
        }
        name.setText(contactName)
        val numbers = mutableListOf<String>()
        contentResolver.query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            arrayOf(ContactsContract.CommonDataKinds.Phone.NUMBER),
            "${ContactsContract.CommonDataKinds.Phone.CONTACT_ID} = ?",
            arrayOf(id),
            null,
        )?.use { cursor ->
            while (cursor.moveToNext()) {
                val number = PhoneNumbers.normalize(cursor.getString(0))
                if (number.isNotBlank() && number !in numbers) numbers += number
            }
        }
        when (numbers.size) {
            0 -> Tokens.dialog(this).setMessage("جهة الاتصال دي مفيش لها رقم. اكتب الرقم يدويًا.")
                .setPositiveButton("تمام", null).show()
            1 -> phone.setText(numbers.first())
            else -> AlertDialog.Builder(this)
                .setTitle("اختر رقم التليفون")
                .setItems(numbers.toTypedArray()) { _, which -> phone.setText(numbers[which]) }
                .setNegativeButton("إلغاء", null)
                .show()
        }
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

    companion object {
        /** معرّف الطرف اللي اتحفظ — بترجعه الشاشة في `setResult` للقايمة. */
        const val EXTRA_SAVED_PARTY_ID = "saved_party_id"

        private const val REQUEST_READ_CONTACTS = 8101
        private const val PICK_CONTACT = 8102
    }
}

/**
 * **سطر السجل لما الرصيد الافتتاحي يتغيّر** (١ يناير ٢٠٢٧).
 *
 * الرصيد الافتتاحي بيحرّك فلوس الطرف من غير فاتورة ولا سند — يعني تعديله مش بيبان في أي مستند،
 * فلازم يبان في سجل النشاط: مين، إمتى، من كام لكام.
 *
 * نفس شكل الصف اللي `BackupStore.logAdd` بيكتبه (الـinsert هناك `private`)، فالمكتوب هنا نسخة
 * مطابقة بالحرف. لما يبقى فيه دالة عامة في `BackupStore`، الجسم ده بيتشال وبتنادي هي.
 */
object PartyOpeningLog {
    const val FIELD = "الرصيد الافتتاحي"
    const val DOC_TYPE = "party"

    fun record(db: BackupStore, partyId: String, before: Double?, after: Double, action: String) {
        db.sql.exec(
            "INSERT INTO activity_log(id, doc_id, doc_type, action, field, old_value, new_value, at_iso, at_ms, who) VALUES(?,?,?,?,?,?,?,?,?,?)",
            listOf(
                java.util.UUID.randomUUID().toString(), partyId, DOC_TYPE, action, FIELD,
                before?.let { plain(it) }, plain(after),
                java.time.Instant.now().toString(), System.currentTimeMillis(), "محلي",
            ),
        )
    }

    /** رقم مقروء في السجل: «1500» و«1500.50» — مش «1500.0». */
    private fun plain(v: Double): String =
        if (v == Math.floor(v) && !v.isInfinite()) v.toLong().toString()
        else String.format(java.util.Locale.US, "%.2f", v)
}
