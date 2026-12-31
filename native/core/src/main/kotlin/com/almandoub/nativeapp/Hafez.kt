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
    fun bills(): List<HfBill>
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

    private fun partyIdOf(merchant: String): String = "hf-m-" + merchant.trim()

    /**
     * يكتب نسخة بصيغة نسختنا الاحتياطية من ملف «احفظ الفواتير».
     *
     * كل الفواتير بتدخل بـ`stock_applied = 1`: حركة المخزون محسوبة جوه أرقام الملف نفسه،
     * فلو حسبناها تاني كنا هنعدّها مرتين. والأصناف بتدخل بكمية الملف زي ما هي (كلها صفر عنده).
     */
    fun convert(source: HafezSource, out: File): Plan {
        val merchants = source.merchants()
        val items = source.items()
        val bills = source.bills()

        // أسماء التجار اللي في الفواتير ومش في جدول التجار: بتدخل كأصناف/أطراف جديدة زي ما هي.
        val merchantByName = LinkedHashMap<String, HfMerchant>()
        for (m in merchants) {
            val n = m.name?.trim().orEmpty()
            if (n.isEmpty()) continue
            if (!merchantByName.containsKey(n)) merchantByName[n] = m
        }
        val billNames = LinkedHashSet<String>()
        for (b in bills) billNames.add(b.merchant.trim())
        val parties = ArrayList<JSONObject>()
        val dues = LinkedHashMap<String, Double>()
        val partyKind = LinkedHashMap<String, String>()
        for ((name, m) in merchantByName) {
            val kind = if (m.kind?.trim() == "S") "supplier" else "customer"
            val id = partyIdOf(name)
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
        for (name in billNames) {
            if (merchantByName.containsKey(name)) continue
            val id = partyIdOf(name)
            partyKind[id] = "customer"
            parties.add(
                JSONObject()
                    .put("id", id).put("name", name).put("kind", "customer")
                    .put("phone", JSONObject.NULL).put("opening_balance", 0.0)
                    .put("price_list_id", JSONObject.NULL),
            )
        }

        // الأصناف: اللي في جدول Item + أي اسم صنف جه في فاتورة ومش موجود.
        val products = ArrayList<JSONObject>()
        val productByName = LinkedHashMap<String, String>()
        var pseq = 0
        for (it in items) {
            val n = it.name?.trim().orEmpty()
            if (n.isEmpty() || productByName.containsKey(n)) continue
            val id = if (it.guid.isBlank()) "hf-i-" + (pseq++) else it.guid
            productByName[n] = id
            products.add(
                JSONObject()
                    .put("id", id).put("name", n).put("code", JSONObject.NULL)
                    .put("qty", it.stock).put("sale_price", 0.0).put("cost_price", 0.0)
                    .put("unit", JSONObject.NULL).put("min_qty", 0.0)
                    .put("unit2_name", JSONObject.NULL).put("unit2_factor", 1.0).put("unit2_price", 0.0),
            )
        }
        for (b in bills) for (l in b.items) {
            val n = l.name?.trim().orEmpty()
            if (n.isEmpty() || productByName.containsKey(n)) continue
            val id = "hf-i-" + (pseq++)
            productByName[n] = id
            products.add(
                JSONObject()
                    .put("id", id).put("name", n).put("code", JSONObject.NULL)
                    .put("qty", 0.0).put("sale_price", 0.0).put("cost_price", 0.0)
                    .put("unit", JSONObject.NULL).put("min_qty", 0.0)
                    .put("unit2_name", JSONObject.NULL).put("unit2_factor", 1.0).put("unit2_price", 0.0),
            )
        }

        var invoices = 0
        var payments = 0
        var cashSales = 0
        var creditSales = 0
        var receipts = 0
        var additions = 0
        var fileTotal = 0.0
        var filePaid = 0.0

        val gz = GZIPOutputStream(FileOutputStream(out), 1 shl 16).bufferedWriter(Charsets.UTF_8)
        try {
            gz.write("{")
            gz.write("\"invoices\":[")
            var first = true
            fun sep() { if (!first) gz.write(","); first = false }
            for (b in bills) {
                val t = b.type.trim()
                if (t != "0" && t != "1") continue
                val notes = notesOf(b.notes)
                val at = iso(b.dateMs)
                // **نقدي ولا آجل؟** بالقرار المتفق عليه: `paid_amount >= bill_total`، مش بعمود النوع.
                val paidUp = b.paid >= b.total - 0.005
                val type = if (paidUp) "cash_sale" else "credit_sale"
                if (paidUp) cashSales++ else creditSales++
                val row = JSONObject()
                    .put("id", b.guid)
                    .put("number", b.serial.toString())
                    .put("invoice_type", type)
                    .put("party_id", partyIdOf(b.merchant))
                    .put("party_name", b.merchant)
                    .put("total", b.total)
                    .put("paid_amount", b.paid)
                    .put("created_at", at)
                    .put("subtotal", b.total)
                    // الخصم بيتسجّل زي ما هو في الملف، مش بيتحسب على الإجمالي.
                    .put("discount", notes?.optDouble("discount", 0.0) ?: 0.0)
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
                sep(); gz.write(row.toString())
                invoices++
                fileTotal += b.total
                filePaid += b.paid
            }
            gz.write("],\"invoice_items\":[")
            first = true
            var seq = 0
            for (b in bills) {
                val t = b.type.trim()
                if (t != "0" && t != "1") continue
                for (l in b.items) {
                    val n = l.name?.trim().orEmpty()
                    val row = JSONObject()
                        .put("id", b.guid + "#" + (seq++))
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
                    sep(); gz.write(row.toString())
                }
            }
            gz.write("],\"payments\":[")
            first = true
            for (b in bills) {
                val t = b.type.trim()
                if (t != "3" && t != "4") continue
                val pid = partyIdOf(b.merchant)
                val kind = partyKind[pid] ?: "customer"
                val normal = if (kind == "supplier") "out" else "in"
                // ٣ بيقلّل الرصيد (الاتجاه الطبيعي للطرف) · ٤ بيزيده (العكس).
                val direction = if (t == "3") normal else (if (normal == "in") "out" else "in")
                if (t == "3") receipts++ else additions++
                val at = iso(b.dateMs)
                val row = JSONObject()
                    .put("id", "hf-p-" + b.guid)
                    .put("party_type", kind)
                    .put("party_id", pid)
                    .put("amount", b.paid)
                    .put("method", JSONObject.NULL)
                    .put("created_at", at)
                    .put("invoice_id", JSONObject.NULL)
                    .put("direction", direction)
                    .put("number", b.serial.toString())
                sep(); gz.write(row.toString())
                payments++
            }
            gz.write("],\"customers\":[")
            first = true
            for (p in parties) {
                if (p.optString("kind") != "customer") continue
                sep(); gz.write(p.toString())
            }
            gz.write("],\"suppliers\":[")
            first = true
            for (p in parties) {
                if (p.optString("kind") != "supplier") continue
                sep(); gz.write(p.toString())
            }
            gz.write("],\"products\":[")
            first = true
            for (p in products) {
                sep(); gz.write(p.toString())
            }
            gz.write("]}")
        } finally {
            gz.flush()
            gz.close()
        }

        return Plan(
            dues = dues,
            parties = parties.size,
            invoices = invoices,
            payments = payments,
            products = products.size,
            items = bills.sumOf { b -> b.items.size },
            cashSales = cashSales,
            creditSales = creditSales,
            receipts = receipts,
            additions = additions,
            fileTotal = Money.round2(fileTotal),
            filePaid = Money.round2(filePaid),
        )
    }
}
