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
                throw IllegalArgumentException("الملف ده مش نسخة «احفظ الفواتير» — ناقص جدول " + missing.joinToString(" · "))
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
        db.rawQuery(
            "SELECT guid, merchant_name, merchant_type, bill_date, bill_total, paid_amount, remaining_amount, bill_remarks " +
                "FROM Bill ORDER BY remaining_amount",
            null,
        ).use { c ->
            while (c.moveToNext()) {
                val g = c.getString(0)
                val remarks = if (c.isNull(7)) null else c.getString(7)
                val notes = try {
                    if (remarks.isNullOrBlank()) null
                    else org.json.JSONObject(remarks).optString("notes", "").ifBlank { null }
                } catch (e: Exception) {
                    null
                }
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
                        merchant = c.getString(1) ?: "",
                        type = (c.getString(2) ?: "0").trim(),
                        dateMs = if (c.isNull(3)) 0L else c.getLong(3),
                        total = if (c.isNull(4)) 0.0 else c.getDouble(4),
                        paid = if (c.isNull(5)) 0.0 else c.getDouble(5),
                        serial = if (c.isNull(6)) 0L else c.getDouble(6).toLong(),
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
