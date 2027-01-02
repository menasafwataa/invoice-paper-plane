package com.almandoub.nativeapp

import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.time.Instant
import java.util.zip.GZIPOutputStream

/**
 * **ملف «احفظ الفواتير»** — قواعد بيانات SQLite بأربع جداول: `Bill` · `BillItem` · `Item` · `Merchant`.
 *
 * المستورد مش بيكتب في جداولنا مباشرة: بيحوّل الملف لنسخة بصيغة نسختنا الاحتياطية ويدخّلها من
 * `importBackup` نفسه — نفس المسار المُختبر، والتصدير بعد كده بيشتغل عادي.
 *
 * الأنواع في الملف (اتأكدت من السلسلة على ١١٬٢٤٥ سطر، مش من العمود):
 * ٠ بيع نقدي · ١ بيع آجل · ٣ سند **بيقلّل** الرصيد بمقداره · ٤ سند **بيزيد** الرصيد بمقداره.
 */
data class HfBill(
    val guid: String,
    /** **مفتاح الطرف** في الملف (`merchant_ref`) — التعرّف بالكيّ مش بالاسم. */
    val merchantRef: String,
    val merchant: String,
    /** ٠ نقدي · ١ آجل · ٣ سند تحصيل · ٤ سند إضافة. */
    val type: String,
    val dateMs: Long,
    val total: Double,
    val paid: Double,
    /** مسلسل المستند في الملف (١..١٣٬٢٨٠) — هو رقم المستند المطبوع. */
    val serial: Long,
    val notes: String?,
    val items: List<HfLine>,
)

data class HfLine(val name: String, val qty: Double, val price: Double, val total: Double)

data class HfItem(val guid: String, val name: String, val stock: Double)

data class HfMerchant(val guid: String, val name: String?, val kind: String?, val due: Double)

/** مصدر بيانات «احفظ الفواتير» — التنفيذ الحقيقي في التطبيق بيقرا SQLite، والتست بيقرا نفس الملف. */
interface HafezSource {
    /**
     * **مستند واحد في المرة**: الملف ١٣ ألف مستند و٦٨ ألف بند — تحميلهم كلهم في الرام مرة واحدة
     * كان بياخد ٥٠ ميجا على الـJVM. النداء ده بيمرّر مستند واحد وبعده بيرميه.
     */
    fun bills(onBill: (HfBill) -> Unit)
    fun items(): List<HfItem>
    fun merchants(): List<HfMerchant>
}

object Hafez {

    /** اسم السند اللي بنضيفه للتسوية — ظاهر في كشف الحساب والسجل، مش مدسوس. */
    const val OPENING_DOC = "رصيد افتتاحي من احفظ الفواتير"

    /** تاريخ السند اللي بنضيفه: قبل أول مستند في الملف (أول مستند ٩ نوفمبر ٢٠٢٤). */
    const val OPENING_DATE = "2024-11-01T00:00:00Z"

    /** نتيجة التحويل: عدّادات الملف اللي هتتقارن بعد الاستيراد، والرصيد اللي المفروض يوصل له كل طرف. */
    data class Plan(
        val dues: Map<String, Double>,
        val parties: Int,
        val invoices: Int,
        val payments: Int,
        val products: Int,
        val items: Int,
        val cashSales: Int,
        val creditSales: Int,
        val receipts: Int,
        val additions: Int,
        val fileTotal: Double,
        val filePaid: Double,
    )

    private fun iso(ms: Long): String = Instant.ofEpochMilli(ms).toString()

    private fun notesOf(remarks: String?): JSONObject? = try {
        if (remarks.isNullOrBlank()) null else JSONObject(remarks)
    } catch (e: Exception) {
        null
    }

    /** معرّف الطرف = معرّف التاجر في الملف (`Merchant.guid`)، مش اسمه. */
    private fun partyIdOf(ref: String): String = "hf-m-" + ref.trim()

    /** صفوف مش أطراف: عدّادات البرنامج القديم وإعداداته. */
    private val JUNK_MERCHANTS = setOf("BILL_COUNTER", "RETURN_COUNTER", "SETTINGS")

    private fun productRow(id: String, name: String, stock: Double): JSONObject = JSONObject()
        .put("id", id).put("name", name).put("code", JSONObject.NULL)
        .put("qty", stock).put("sale_price", 0.0).put("cost_price", 0.0)
        .put("unit", JSONObject.NULL).put("min_qty", 0.0)
        .put("unit2_name", JSONObject.NULL).put("unit2_factor", 1.0).put("unit2_price", 0.0)

    /**
     * يكتب نسخة بصيغة نسختنا الاحتياطية من ملف «احفظ الفواتير».
     *
     * كل الفواتير بتدخل بـ`stock_applied = 1`: حركة المخزون محسوبة جوه أرقام الملف نفسه،
     * فلو حسبناها تاني كنا هنعدّها مرتين. والأصناف بتدخل بكمية الملف زي ما هي (كلها صفر عنده).
     */
    fun convert(source: HafezSource, out: File): Plan {
        val merchants = source.merchants()
        val items = source.items()

        val merchantByRef = LinkedHashMap<String, HfMerchant>()
        val merchantNameByRef = LinkedHashMap<String, String>()
        for (m in merchants) {
            val ref = m.guid.trim()
            val n = m.name?.trim().orEmpty()
            // **مش أطراف**: عدّادات البرنامج وإعداداته وصفوف من غير نوع صالح.
            if (ref.isEmpty() || n.isEmpty() || ref in JUNK_MERCHANTS) continue
            val kind = m.kind?.trim().orEmpty()
            if (kind != "C" && kind != "S") continue
            if (!merchantByRef.containsKey(ref)) {
                merchantByRef[ref] = m
                merchantNameByRef[ref] = n
            }
        }
        val parties = ArrayList<JSONObject>()
        val dues = LinkedHashMap<String, Double>()
        val partyKind = LinkedHashMap<String, String>()
        for ((ref, m) in merchantByRef) {
            val name = merchantNameByRef[ref] ?: continue
            val kind = if (m.kind?.trim() == "S") "supplier" else "customer"
            val id = partyIdOf(ref)
            partyKind[id] = kind
            parties.add(
                JSONObject()
                    .put("id", id).put("name", name).put("kind", kind)
                    .put("phone", JSONObject.NULL).put("opening_balance", 0.0)
                    .put("price_list_id", JSONObject.NULL),
            )
            // **كل تاجر** بيدخل هنا، حتى اللي `due_amount` بتاعه صفر: الفرق بيتحسب بعد الاستيراد،
            // وممكن يكون عنده مستندات ورصيدها مش صفر والملف بيقول صفر — فالتسوية لازم تشمله.
            dues[id] = m.due
        }

        val products = ArrayList<JSONObject>()
        val productByName = LinkedHashMap<String, String>()
        var pseq = 0
        for (it in items) {
            val n = it.name?.trim().orEmpty()
            if (n.isEmpty() || productByName.containsKey(n)) continue
            val id = if (it.guid.isBlank()) "hf-i-" + (pseq++) else it.guid
            productByName[n] = id
            products.add(productRow(id, n, it.stock))
        }

        var invoices = 0
        var payments = 0
        var cashSales = 0
        var creditSales = 0
        var receipts = 0
        var additions = 0
        var fileTotal = 0.0
        var filePaid = 0.0
        var lineSeq = 0

        // **مستند واحد في المرة**: الفواتير والبنود بيتكتبوا في ملفين مؤقتين (مش في الرام)،
        // والسندات (٢٬٤٤٤) بتتجمع كنص صغير. بعدها بنلف الملفين في الـgzip.
        val invTmp = File(out.parentFile, out.name + ".inv")
        val itemTmp = File(out.parentFile, out.name + ".itm")
        val payBuf = StringBuilder()
        val invW = invTmp.bufferedWriter(Charsets.UTF_8)
        val itemW = itemTmp.bufferedWriter(Charsets.UTF_8)
        var firstInv = true
        var firstItem = true
        var firstPay = true
        try {
            source.bills { b ->
                val t = b.type.trim()
                val partyRef = b.merchantRef.trim().ifBlank { b.merchant.trim() }
                val pid = partyIdOf(partyRef)
                val partyName = b.merchant.trim().ifBlank { merchantNameByRef[partyRef] ?: "" }
                if (t == "0" || t == "1") {
                    val notes = notesOf(b.notes)
                    val at = iso(b.dateMs)
                    // **النوع من الملف** (٠ نقدي · ١ آجل)، مش من «اتدفعت ولا لأ»: فاتورة آجلة
                    // اتدفعت بعدين بتفضل آجلة، وإلا التقارير تنقلب.
                    val type = if (t == "0") "cash_sale" else "credit_sale"
                    if (t == "0") cashSales++ else creditSales++
                    // **`bill_total` في ملف «احفظ الفواتير» = مجموع البنود بالحرف، والخصم
                    // مكتوب جنبه ومش مطروح منه** (عيب ١٨، ٢ يناير ٢٠٢٧). الدليل من ملف مينا
                    // نفسه: ١٥١٥ فاتورة عليها خصم، و**كلها** `bill_total` = مجموع بنودها
                    // بالقرش. فلو كتبنا `subtotal = b.total` مع `discount = d`، المعادلة
                    // (`subtotal − discount = total`) بتطلع ناقصة `d` — الإجمالي نفسه سليم
                    // والمجموع الفرعي غلط. الصح: `subtotal = total + discount` فيفضل
                    // `subtotal − discount == total == مجموع البنود`.
                    val discountValue = notes?.optDouble("discount", 0.0) ?: 0.0
                    val row = JSONObject()
                        .put("id", b.guid)
                        .put("number", b.serial.toString())
                        .put("invoice_type", type)
                        .put("party_id", pid)
                        .put("party_name", partyName)
                        .put("total", b.total)
                        .put("paid_amount", b.paid)
                        .put("created_at", at)
                        .put("subtotal", Money.round2(b.total + discountValue))
                        .put("discount", discountValue)
                        .put("extra_total", 0.0)
                        .put("notes", notes?.optString("notes", "")?.ifBlank { null } ?: JSONObject.NULL)
                        .put("payment_recorded", true)
                        .put("refund_cash", 0.0)
                        .put("stock_applied", true)
                        .put("updated_at", at)
                        .put("created_ms", b.dateMs)
                        .put("balance_block", JSONObject.NULL)
                        .put("ref_invoice_id", JSONObject.NULL)
                        .put("paid_parts", JSONObject.NULL)
                        .put("extra_charges", JSONObject.NULL)
                    if (!firstInv) invW.write(",")
                    firstInv = false
                    invW.write(row.toString())
                    invoices++
                    fileTotal += b.total
                    filePaid += b.paid
                    for (l in b.items) {
                        val n = l.name?.trim().orEmpty()
                        if (n.isNotEmpty() && !productByName.containsKey(n)) {
                            val id = "hf-i-" + (pseq++)
                            productByName[n] = id
                            products.add(productRow(id, n, 0.0))
                        }
                        val li = JSONObject()
                            .put("id", b.guid + "#" + (lineSeq++))
                            .put("invoice_id", b.guid)
                            .put("product_id", productByName[n] ?: JSONObject.NULL)
                            .put("product_name", n)
                            .put("unit", JSONObject.NULL)
                            .put("qty", l.qty)
                            .put("price", l.price)
                            .put("total", l.total)
                            .put("unit_cost", JSONObject.NULL)
                            .put("unit_factor", 1.0)
                            .put("expiry_date", JSONObject.NULL)
                        if (!firstItem) itemW.write(",")
                        firstItem = false
                        itemW.write(li.toString())
                    }
                } else if (t == "3" || t == "4") {
                    val kind = partyKind[pid] ?: "customer"
                    val normal = if (kind == "supplier") "out" else "in"
                    val direction = if (t == "3") normal else (if (normal == "in") "out" else "in")
                    if (t == "3") receipts++ else additions++
                    if (!firstPay) payBuf.append(",")
                    firstPay = false
                    payBuf.append(
                        JSONObject()
                            .put("id", "hf-p-" + b.guid)
                            .put("party_type", kind)
                            .put("party_id", pid)
                            .put("amount", b.paid)
                            .put("method", JSONObject.NULL)
                            .put("created_at", iso(b.dateMs))
                            .put("invoice_id", JSONObject.NULL)
                            .put("direction", direction)
                            .put("number", b.serial.toString())
                            .toString(),
                    )
                    payments++
                }
                // أطراف ظهرت في الفواتير ومش في جدول التجار — بالكيّ مش بالاسم.
                if (partyRef.isNotEmpty() && partyName.isNotEmpty() && !partyKind.containsKey(pid)) {
                    partyKind[pid] = "customer"
                    parties.add(
                        JSONObject()
                            .put("id", pid).put("name", partyName).put("kind", "customer")
                            .put("phone", JSONObject.NULL).put("opening_balance", 0.0)
                            .put("price_list_id", JSONObject.NULL),
                    )
                }
            }
        } finally {
            invW.flush(); invW.close()
            itemW.flush(); itemW.close()
        }

        val gz = GZIPOutputStream(FileOutputStream(out), 1 shl 16).bufferedWriter(Charsets.UTF_8)
        try {
            gz.write("{\"invoices\":[")
            invTmp.bufferedReader(Charsets.UTF_8).use { r -> r.copyTo(gz) }
            gz.write("],\"invoice_items\":[")
            itemTmp.bufferedReader(Charsets.UTF_8).use { r -> r.copyTo(gz) }
            gz.write("],\"payments\":[")
            gz.write(payBuf.toString())
            gz.write("],\"customers\":[")
            var first = true
            for (p in parties) {
                if (p.optString("kind") != "customer") continue
                if (!first) gz.write(","); first = false
                gz.write(p.toString())
            }
            gz.write("],\"suppliers\":[")
            first = true
            for (p in parties) {
                if (p.optString("kind") != "supplier") continue
                if (!first) gz.write(","); first = false
                gz.write(p.toString())
            }
            gz.write("],\"products\":[")
            first = true
            for (p in products) {
                if (!first) gz.write(","); first = false
                gz.write(p.toString())
            }
            gz.write("]")
            // **بيان الأرقام في الملف** (ob-111h): من غيره `writeImportCheck` بيدور على
            // `_meta.rows_per_table` فما يلاقيهوش، الحلقة كلها بتتخطى، والختم بيطلع
            // «✓ مطابق للملف» **من غير أي مقارنة**. العدّادات دي هي اللي الملف بيقولها،
            // والقاعدة بتتقارن بيها بعد الاستيراد.
            gz.write(",\"_meta\":")
            gz.write(
                JSONObject()
                    .put(
                        "rows_per_table",
                        JSONObject()
                            .put("invoices", invoices)
                            .put("invoice_items", lineSeq)
                            .put("payments", payments)
                            .put("products", products.size)
                            .put("customers", parties.count { it.optString("kind") == "customer" })
                            .put("suppliers", parties.count { it.optString("kind") == "supplier" }),
                    )
                    .put(
                        "sums",
                        JSONObject()
                            .put("invoices_total", Money.round2(fileTotal))
                            .put("invoices_paid", Money.round2(filePaid)),
                    )
                    .put("exported_at", iso(System.currentTimeMillis()))
                    .put("source", "hafez")
                    .toString(),
            )
            gz.write("}")
        } finally {
            gz.flush()
            gz.close()
            invTmp.delete()
            itemTmp.delete()
        }

        return Plan(
            dues = dues,
            parties = parties.size,
            invoices = invoices,
            payments = payments,
            products = products.size,
            items = lineSeq,
            cashSales = cashSales,
            creditSales = creditSales,
            receipts = receipts,
            additions = additions,
            fileTotal = Money.round2(fileTotal),
            filePaid = Money.round2(filePaid),
        )
    }
}
