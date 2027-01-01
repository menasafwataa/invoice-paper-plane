package com.almandoub.nativeapp

import android.database.sqlite.SQLiteDatabase

/**
 * **قارئ ملف «احفظ الفواتير»** — نسخة SQLite بأربع جداول (`Bill` · `BillItem` · `Item` · `Merchant`).
 *
 * الملف بيتفتح **للقراءة بس**: المستورد مش بيكتب فيه ولا بيعدّله.
 */
class HafezSqlite private constructor(private val db: SQLiteDatabase) : HafezSource {

    companion object {
        private val TABLES = listOf("Bill", "BillItem", "Item", "Merchant")

        /** بيتأكد إن الملف نسخة «احفظ الفواتير» فعلًا قبل أي استيراد، ويقول الناقص بالاسم. */
        fun open(path: String): HafezSqlite {
            val db = SQLiteDatabase.openDatabase(path, null, SQLiteDatabase.OPEN_READONLY)
            val found = HashSet<String>()
            db.rawQuery("SELECT name FROM sqlite_master WHERE type='table'", null).use { c ->
                while (c.moveToNext()) found.add(c.getString(0) ?: "")
            }
            val missing = TABLES.filter { it !in found }
            if (missing.isNotEmpty()) {
                db.close()
                throw IllegalArgumentException("الملف ده مش ملف برنامج حسابات معروف — ناقص جدول " + missing.joinToString(" · "))
            }
            return HafezSqlite(db)
        }
    }

    override fun merchants(): List<HfMerchant> {
        val out = ArrayList<HfMerchant>()
        db.rawQuery("SELECT guid, merchant_name, merchant_type, due_amount FROM Merchant", null).use { c ->
            while (c.moveToNext()) {
                out.add(
                    HfMerchant(
                        guid = c.getString(0) ?: "",
                        name = if (c.isNull(1)) null else c.getString(1),
                        kind = if (c.isNull(2)) null else c.getString(2),
                        due = if (c.isNull(3)) 0.0 else c.getDouble(3),
                    ),
                )
            }
        }
        return out
    }

    override fun items(): List<HfItem> {
        val out = ArrayList<HfItem>()
        db.rawQuery("SELECT guid, item_name, item_stock FROM Item", null).use { c ->
            while (c.moveToNext()) {
                out.add(
                    HfItem(
                        guid = c.getString(0) ?: "",
                        name = c.getString(1) ?: "",
                        stock = if (c.isNull(2)) 0.0 else c.getDouble(2),
                    ),
                )
            }
        }
        return out
    }

    /**
     * **مستند واحد في المرة** — مش بنحمّل الـ١٣ ألف مستند والـ٦٨ ألف بند في الرام.
     * كل مستند بياخد بنوده من استعلام واحد على مفتاح `bill_guid`.
     */
    override fun bills(onBill: (HfBill) -> Unit) {
        // **الأعمدة اللي الملف الحقيقي فيه** (اتأكدت من `backup_2026-12-31`: ١٣٬١٤٤ مستند):
        // guid · merchant_ref (مفتاح الطرف) · merchant_name · merchant_type · bill_date ·
        // bill_total · paid_amount · remaining_amount · bill_remarks.
        // - `remaining_amount` في الملف ده **مسلسل المستند** (١، ٢، ٣ … ١٣٢٨٠) — مش فلوس.
        // - نوع المستند من `bill_remarks.billType` (٠ نقدي · ١ آجل · ٣ قبض · ٤ صرف)،
        //   وعمود `merchant_type` بيطابقه في الملف ده، فبناخد الـJSON وبنرجع للعمود لو ناقص.
        db.rawQuery(
            "SELECT guid, merchant_ref, merchant_name, merchant_type, bill_date, bill_total, " +
                "paid_amount, remaining_amount, bill_remarks FROM Bill ORDER BY remaining_amount",
            null,
        ).use { c ->
            while (c.moveToNext()) {
                val g = c.getString(0)
                val merchantRef = if (c.isNull(1)) "" else (c.getString(1) ?: "")
                val remarks = if (c.isNull(8)) null else c.getString(8)
                val json = try {
                    if (remarks.isNullOrBlank()) null else org.json.JSONObject(remarks)
                } catch (e: Exception) {
                    null
                }
                val notes = json?.optString("notes", "")?.ifBlank { null }
                val billType = if (json != null && json.has("billType")) json.optInt("billType", -1) else -1
                val typeCol = if (c.isNull(3)) "" else (c.getString(3) ?: "")
                val lines = ArrayList<HfLine>(4)
                db.rawQuery(
                    "SELECT item_name, item_quantity, item_price, item_total FROM BillItem WHERE bill_guid = ? ORDER BY rowid",
                    arrayOf(g),
                ).use { lc ->
                    while (lc.moveToNext()) {
                        lines.add(
                            HfLine(
                                name = lc.getString(0) ?: "",
                                qty = if (lc.isNull(1)) 0.0 else lc.getDouble(1),
                                price = if (lc.isNull(2)) 0.0 else lc.getDouble(2),
                                total = if (lc.isNull(3)) 0.0 else lc.getDouble(3),
                            ),
                        )
                    }
                }
                onBill(
                    HfBill(
                        guid = g,
                        merchantRef = merchantRef,
                        merchant = c.getString(2) ?: "",
                        type = (if (billType >= 0) billType.toString() else typeCol).trim(),
                        dateMs = if (c.isNull(4)) 0L else c.getLong(4),
                        total = if (c.isNull(5)) 0.0 else c.getDouble(5),
                        paid = if (c.isNull(6)) 0.0 else c.getDouble(6),
                        serial = if (c.isNull(7)) 0L else c.getDouble(7).toLong(),
                        notes = notes,
                        items = lines,
                    ),
                )
            }
        }
    }

    fun close() {
        db.close()
    }
}
