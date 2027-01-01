package com.almandoub.nativeapp

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **استيراد من إكسل**: عملاء وموردين، أو أصناف — من ملف `.xlsx` أو `.csv`.
 *
 * المحرّك `SheetImport` بيقرا الملف ويخمّن الأعمدة؛ الشاشة دي بتورّي التخطيط وتخلي المستخدم
 * يعدّله، وبعدين بتكتب في القاعدة بـ`saveParty`/`saveItem` — نفس مسار الإضافة اليدوية،
 * فمفيش مسار كتابة تاني بيتسرّب منه رقم غلط.
 *
 * - العناوين بتتدوّر في أول ٣٠ سطر (ملفات مينا فيها سطرين عنوان فوق الجدول).
 * - الصفوف اللي مفيهاش الاسم بتتخطى وتتحسب في التقرير.
 * - السقف ٥٠٠٠ صف في المرة — أكتر من كده يتقسم لملفات.
 */
class ImportActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var col: LinearLayout
    private lateinit var status: TextView

    private var kind = "parties"
    private var headers: List<String> = emptyList()
    private var rows: List<List<String>> = emptyList()
    private var mapping: MutableMap<String, Int> = LinkedHashMap()
    private var loadedName: String = ""
    private var busy = false

    private val partyFields = listOf("party_name", "party_phone", "party_kind", "opening_balance")
    private val itemFields = listOf("product_name", "product_code", "barcode", "unit", "sale_price", "cost_price", "stock_qty", "reorder_level")
    private fun fields() = if (kind == "parties") partyFields else itemFields

    private fun fieldLabel(f: String): String = when (f) {
        "party_name" -> "الاسم"
        "party_phone" -> "التليفون"
        "party_kind" -> "عميل/مورد"
        "opening_balance" -> "الرصيد الافتتاحي"
        "product_name" -> "اسم الصنف"
        "product_code" -> "الكود"
        "barcode" -> "الباركود"
        "unit" -> "الوحدة"
        "sale_price" -> "سعر البيع"
        "cost_price" -> "سعر التكلفة"
        "stock_qty" -> "المخزون"
        "reorder_level" -> "حد الطلب"
        else -> f
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 24, 24, 40)
        }
        val scroll = ScrollView(this)
        scroll.addView(col)
        setContentView(scroll)
        Thread {
            db = AndroidDb.get(this)
            runOnUiThread { build() }
        }.start()
    }

    private fun build() {
        col.removeAllViews()
        col.addView(TextView(this).apply {
            text = "استيراد من إكسل"
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setPadding(0, 0, 0, 8)
        })
        val kinds = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for ((key, label) in listOf("parties" to "عملاء وموردين", "items" to "أصناف")) {
            kinds.addView(Tokens.action(this, label, primary = kind == key).apply {
                setOnClickListener {
                    kind = key
                    headers = emptyList(); rows = emptyList(); mapping.clear(); loadedName = ""
                    build()
                }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        col.addView(kinds)
        col.addView(Tokens.action(this, "اختار ملف إكسل (.xlsx) أو CSV", primary = true).apply {
            setOnClickListener { pickFile() }
        })
        status = TextView(this).apply {
            textSize = 13f
            setTextColor(Tokens.textMuted)
            setPadding(0, 8, 0, 8)
        }
        col.addView(status)

        if (headers.isEmpty()) {
            status.text = "لسه مفيش ملف. اختار الملف وهنقرا العناوين ونخمّن الأعمدة."
            return
        }
        status.text = "الملف: $loadedName · ${rows.size} صف"
        col.addView(TextView(this).apply {
            text = "الأعمدة"
            textSize = 16f
            setTypeface(android.graphics.Typeface.DEFAULT_BOLD)
            setTextColor(Tokens.textPrimary)
            setPadding(0, 12, 0, 4)
        })
        for (f in fields()) {
            val idx = mapping[f]
            val label = fieldLabel(f) + ": " + (idx?.let { headers.getOrNull(it).orEmpty() } ?: "مش محدد")
            col.addView(Tokens.action(this, label).apply {
                setTextColor(if (idx == null && f != "party_phone" && f != "opening_balance" &&
                    f != "product_code" && f != "barcode" && f != "unit" && f != "reorder_level" && f != "cost_price")
                    Tokens.negative else Tokens.textPrimary)
                setOnClickListener { pickColumn(f) }
            })
        }
        val nameField = if (kind == "parties") "party_name" else "product_name"
        if (mapping[nameField] == null) {
            col.addView(TextView(this).apply {
                text = "لازم تحدد عمود «" + fieldLabel(nameField) + "» قبل الاستيراد."
                textSize = 13f
                setTextColor(Tokens.negative)
                setPadding(0, 8, 0, 0)
            })
        }
        col.addView(Tokens.action(this, "استورد " + rows.size + " صف", primary = true).apply {
            isEnabled = mapping[nameField] != null && rows.isNotEmpty()
            setOnClickListener { doImport() }
        })
    }

    private fun pickFile() {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }
        try {
            startActivityForResult(i, REQUEST_FILE)
        } catch (e: Throwable) {
            Tokens.dialog(this).setMessage("مش قادر أفتح ملفات الجهاز.").setPositiveButton("تمام", null).show()
        }
    }

    @Deprecated("Activity result without AndroidX")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQUEST_FILE || resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        loadFile(uri)
    }

    private fun loadFile(uri: Uri) {
        val name = try {
            contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        } catch (e: Throwable) {
            null
        } ?: "ملف"
        status.text = "بيقرا $name…"
        Thread {
            val error = try {
                val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw IllegalStateException("الملف مش مقروء")
                val fmt = SheetImport.detect(bytes)
                val all = ArrayList<List<String>>()
                when (fmt) {
                    SheetImport.Format.XLS_OLD -> throw IllegalStateException("صيغة xls القديمة مش مدعومة — احفظ الملف xlsx أو csv")
                    SheetImport.Format.CSV -> {
                        val text = SheetImport.decodeCsv(bytes)
                        val lines = text.split('\n')
                        val sep = SheetImport.guessSeparator(lines)
                        for (line in lines) {
                            if (all.size >= MAX_ROWS + 60) break
                            if (line.isBlank()) continue
                            all.add(SheetImport.splitLine(line.trimEnd('\r'), sep))
                        }
                    }
                    else -> {
                        SheetImport.rows({ contentResolver.openInputStream(uri)!! }, 0) { row ->
                            if (all.size < MAX_ROWS + 60) all.add(row)
                        }
                    }
                }
                val h = SheetImport.headerRow(all, fields())
                if (h < 0) throw IllegalStateException("مش لاقي سطر عناوين — لازم يكون فيه عمود اسم")
                val head = all[h]
                val data = all.drop(h + 1).filter { r -> r.any { it.isNotBlank() } }.take(MAX_ROWS)
                val guessed = SheetImport.guess(head, fields())
                null to Triple(head, data, guessed)
            } catch (e: Throwable) {
                e to null
            }
            runOnUiThread {
                val e = error.first
                if (e != null) {
                    status.text = ""
                    Tokens.dialog(this).setMessage(ScreenError.text(e, "قراءة الملف")).setPositiveButton("تمام", null).show()
                    return@runOnUiThread
                }
                val t = error.second ?: return@runOnUiThread
                headers = t.first
                rows = t.second
                mapping = LinkedHashMap()
                for ((colIdx, f) in t.third) mapping[f] = colIdx
                loadedName = name
                build()
            }
        }.start()
    }

    private fun pickColumn(field: String) {
        val items = ArrayList<String>()
        items.add("مش محدد")
        items.addAll(headers)
        Tokens.dialog(this).setTitle("عمود «" + fieldLabel(field) + "»")
            .setItems(items.toTypedArray()) { _, which ->
                mapping.remove(field)
                if (which > 0) {
                    val colIdx = which - 1
                    // العمود ما يتكررش على حقلين.
                    val old = mapping.entries.firstOrNull { it.value == colIdx }?.key
                    if (old != null) mapping.remove(old)
                    mapping[field] = colIdx
                }
                build()
            }.show()
    }

    private fun doImport() {
        if (busy) return
        busy = true
        val nameField = if (kind == "parties") "party_name" else "product_name"
        if (mapping[nameField] == null) {
            busy = false
            return
        }
        val kindNow = kind
        val map = HashMap(mapping)
        val data = rows
        status.text = "بيستورد…"
        Thread {
            var created = 0
            var skipped = 0
            val problems = ArrayList<String>()
            for ((i, r) in data.withIndex()) {
                fun cell(f: String): String? = map[f]?.let { r.getOrNull(it)?.trim() }?.takeIf { it.isNotEmpty() }
                val name = cell(nameField)
                if (name == null) {
                    skipped++
                    continue
                }
                try {
                    if (kindNow == "parties") {
                        val kindText = cell("party_kind").orEmpty()
                        val partyKind = if (kindText.contains("مورد") || kindText.contains("supplier", true)) "supplier" else "customer"
                        db.saveParty(
                            BackupStore.PartyDraft(
                                kind = partyKind,
                                name = name,
                                phone = cell("party_phone")?.let { PhoneNumbers.normalize(it) }?.ifEmpty { null },
                                openingBalance = SheetImport.number(cell("opening_balance")) ?: 0.0,
                            )
                        )
                    } else {
                        db.saveItem(
                            BackupStore.ItemDraft(
                                name = name,
                                code = cell("product_code"),
                                barcode = cell("barcode"),
                                unit = cell("unit"),
                                salePrice = SheetImport.number(cell("sale_price")) ?: 0.0,
                                costPrice = SheetImport.number(cell("cost_price")) ?: 0.0,
                                qty = SheetImport.number(cell("stock_qty")) ?: 0.0,
                                minQty = SheetImport.number(cell("reorder_level")) ?: 0.0,
                            )
                        )
                    }
                    created++
                } catch (e: Throwable) {
                    skipped++
                    if (problems.size < 5) problems.add("صف ${i + 1}")
                }
            }
            runOnUiThread {
                busy = false
                status.text = ""
                val message = buildString {
                    append("اتضاف $created")
                    if (skipped > 0) append(" · اتخطى $skipped")
                    if (problems.isNotEmpty()) append("\nصفوف فيها مشكلة: " + problems.joinToString(" · "))
                }
                Tokens.dialog(this).setMessage(message).setPositiveButton("تمام") { _, _ -> build() }.show()
            }
        }.start()
    }

    companion object {
        private const val REQUEST_FILE = 8301
        private const val MAX_ROWS = 5000
    }
}
