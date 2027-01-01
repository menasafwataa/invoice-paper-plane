package com.almandoub.nativeapp.backup

import org.json.JSONObject
import java.io.BufferedWriter
import java.io.File
import java.io.OutputStreamWriter
import java.util.Random
import java.util.zip.GZIPOutputStream

/**
 * **بيانات بحجم بيانات مينا الحقيقية** (٢٨ ديسمبر ٢٠٢٦: ١٣٬١١٠ فاتورة · ٦٧٬٨٥٤ بند · ٢١٨ طرف ·
 * ٣٬٨٧٥ سند · ٣٠٤ حركة مخزون)، مكتوبة بنفس شكل ملف النسخة اللي البرنامج بيصدّره.
 *
 * ليه مولّدة مش منقولة: ملف مينا فيه بيانات عملائه ومش مكانه مستودع الكود. المولّد بيطلع نفس
 * الحجم ونفس الأنواع ونفس علاقات الأرقام (إجمالي الفاتورة = مجموع بنودها − الخصم + الإضافات)،
 * فالاختبار بيقيس نفس اللي هيحصل على تليفونه — بس من غير اسم عميل واحد.
 */
object RealSizeData {

    data class Shape(
        val invoices: Int = 13_110,
        val customers: Int = 208,
        val suppliers: Int = 10,
        val products: Int = 399,
        val payments: Int = 3_875,
        val movements: Int = 304,
        val expenses: Int = 120,
        val cheques: Int = 24,
        val priceLists: Int = 3,
        val linesPerInvoice: Double = 5.2,
    )

    private fun round2(v: Double): Double = Math.round(v * 100.0) / 100.0

    private fun q(s: String?): String = if (s == null) "null" else JSONObject.quote(s)

    private fun daysAgo(rnd: Random): String {
        // من نوفمبر ٢٠٢٤ لحد ٢٨ ديسمبر ٢٠٢٦
        val start = 1_730_448_000_000L // 2024-11-01T00:00:00Z
        val end = 1_798_416_000_000L // 2026-12-28T00:00:00Z
        val ms = start + (rnd.nextDouble() * (end - start)).toLong()
        return java.time.Instant.ofEpochMilli(ms).toString()
    }

    fun write(target: File, shape: Shape = Shape(), seed: Long = 20261228L) {
        val rnd = Random(seed)
        target.parentFile?.mkdirs()

        val products = ArrayList<Triple<String, Double, Double>>(shape.products) // id, sale, cost
        val customers = ArrayList<String>(shape.customers)
        val suppliers = ArrayList<String>(shape.suppliers)

        val counts = LinkedHashMap<String, Int>()
        fun bump(t: String, n: Int = 1) { counts[t] = (counts[t] ?: 0) + n }

        GZIPOutputStream(target.outputStream(), 1 shl 16).use { gz ->
            val w = BufferedWriter(OutputStreamWriter(gz, Charsets.UTF_8), 1 shl 16)
            w.write("{")

            // ---- products ----
            w.write("\"products\":[")
            for (i in 0 until shape.products) {
                if (i > 0) w.write(",")
                val id = "prod-%05d".format(i)
                val sale = round2(5 + rnd.nextDouble() * 495)
                val cost = round2(sale * (0.6 + rnd.nextDouble() * 0.25))
                products.add(Triple(id, sale, cost))
                val qty = round2(rnd.nextDouble() * 500)
                w.write(
                    "{" + "\"id\":${q(id)},\"name\":${q("صنف رقم ${i + 1}")},\"code\":${q("P%05d".format(i))}," +
                        "\"qty\":$qty,\"sale_price\":$sale,\"cost_price\":$cost,\"unit\":${q("قطعة")},\"min_qty\":10," +
                        "\"created_at\":${q(daysAgo(rnd))}}",
                )
                bump("products")
            }
            w.write("],")

            // ---- customers / suppliers ----
            fun parties(table: String, label: String, n: Int, opening: (Int) -> Double, out: MutableList<String>) {
                w.write("\"$table\":[")
                for (i in 0 until n) {
                    if (i > 0) w.write(",")
                    val id = "$table-%04d".format(i)
                    out.add(id)
                    val ob = opening(i)
                    w.write(
                        "{" + "\"id\":${q(id)},\"name\":${q("$label رقم ${i + 1}")}," +
                            "\"phone\":${q("0100%07d".format(i))},\"opening_balance\":$ob," +
                            "\"created_at\":${q(daysAgo(rnd))}}",
                    )
                    bump(table)
                }
                w.write("],")
            }
            parties("customers", "عميل", shape.customers, { i -> if (i % 7 == 0) round2(rnd.nextDouble() * 2000) else 0.0 }, customers)
            parties("suppliers", "مورد", shape.suppliers, { i -> if (i % 3 == 0) round2(rnd.nextDouble() * 5000) else 0.0 }, suppliers)

            // ---- invoices + lines ----
            val types = listOf("cash_sale", "credit_sale", "credit_sale", "purchase", "sale_return")
            val prefixes = mapOf(
                "cash_sale" to "L-CS-", "credit_sale" to "L-CR-", "purchase" to "L-PU-", "sale_return" to "L-SR-",
            )
            val seq = HashMap<String, Int>()

            // البنود بتتكتب في مصفوفة لوحدها، فبنولّدها الأول ونخزّن نصها (بحجمها الحقيقي تقريبًا).
            val linesByInvoice = ArrayList<StringBuilder>(shape.invoices)
            var linesWritten = 0
            val invoiceMeta = ArrayList<Array<Any>>(shape.invoices)
            for (i in 0 until shape.invoices) {
                val type = types[rnd.nextInt(types.size)]
                val n = seq.merge(type, 1, Int::plus)!!
                val number = prefixes[type] + "%05d".format(n)
                val isPurchase = type == "purchase"
                val partyId = if (isPurchase) suppliers[rnd.nextInt(suppliers.size)] else customers[rnd.nextInt(customers.size)]
                val partyName = (if (isPurchase) "مورد رقم " else "عميل رقم ") +
                    (partyId.substringAfterLast('-').toInt() + 1)
                val createdAt = daysAgo(rnd)
                val lineCount = maxOf(1, Math.round(shape.linesPerInvoice + (rnd.nextDouble() - 0.5) * 3).toInt())
                val sb = StringBuilder()
                var subtotal = 0.0
                for (j in 0 until lineCount) {
                    if (j > 0) sb.append(',')
                    val p = products[rnd.nextInt(products.size)]
                    val qty = 1 + rnd.nextInt(20)
                    val price = round2(if (isPurchase) p.third else p.second)
                    val total = round2(qty * price)
                    subtotal += total
                    sb.append(
                        "{" + "\"id\":\"line-${i}-${j}\",\"invoice_id\":${q("inv-%05d".format(i))}," +
                            "\"product_id\":${q(p.first)},\"product_name\":${q("صنف رقم ${p.first.substringAfterLast('-').toInt() + 1}")}," +
                            "\"unit\":\"قطعة\",\"qty\":$qty,\"price\":$price,\"total\":$total," +
                            "\"unit_cost\":${p.third},\"unit_factor\":1,\"created_at\":${q(createdAt)}}",
                    )
                    linesWritten++
                    bump("invoice_items")
                }
                linesByInvoice.add(sb)
                val discount = if (rnd.nextInt(5) == 0) round2(rnd.nextDouble() * 50) else 0.0
                val extra = if (rnd.nextInt(9) == 0) round2(rnd.nextDouble() * 30) else 0.0
                val total = round2(subtotal - discount + extra)
                val paid = when (type) {
                    "cash_sale" -> total
                    "sale_return" -> 0.0
                    else -> if (rnd.nextBoolean()) round2(total * rnd.nextDouble()) else 0.0
                }
                invoiceMeta.add(
                    arrayOf(
                        "inv-%05d".format(i), number, type, partyId, partyName, round2(subtotal), discount,
                        total, paid, createdAt, extra,
                    ),
                )
            }

            w.write("\"invoices\":[")
            for ((i, m) in invoiceMeta.withIndex()) {
                if (i > 0) w.write(",")
                w.write(
                    "{" + "\"id\":${q(m[0] as String)},\"number\":${q(m[1] as String)},\"invoice_type\":${q(m[2] as String)}," +
                        "\"party_id\":${q(m[3] as String)},\"party_name\":${q(m[4] as String)}," +
                        "\"subtotal\":${m[5]},\"discount\":${m[6]},\"total\":${m[7]},\"paid_amount\":${m[8]}," +
                        "\"payment_recorded\":true,\"notes\":null,\"refund_cash\":0,\"extra_charges\":[]," +
                        "\"extra_total\":${m[10]},\"stock_applied\":true," +
                        "\"created_at\":${q(m[9] as String)},\"updated_at\":${q(m[9] as String)}," +
                        "\"ref_invoice_id\":null,\"paid_parts\":[]}",
                )
                bump("invoices")
            }
            w.write("],")

            w.write("\"invoice_items\":[")
            for ((i, sb) in linesByInvoice.withIndex()) {
                if (i > 0 && sb.isNotEmpty()) w.write(",")
                w.write(sb.toString())
            }
            w.write("],")

            // ---- payments (سندات) ----
            w.write("\"payments\":[")
            for (i in 0 until shape.payments) {
                if (i > 0) w.write(",")
                val customer = rnd.nextBoolean()
                val party = if (customer) customers[rnd.nextInt(customers.size)] else suppliers[rnd.nextInt(suppliers.size)]
                val amount = round2(1 + rnd.nextDouble() * 3000)
                val dir = if (customer) "in" else "out"
                w.write(
                    "{" + "\"id\":${q("pay-%05d".format(i))},\"number\":${q((if (customer) "L-RV-" else "L-PV-") + "%05d".format(i + 1))}," +
                        "\"party_type\":${q(if (customer) "customer" else "supplier")},\"party_id\":${q(party)}," +
                        "\"amount\":$amount,\"method\":\"cash\",\"direction\":${q(dir)},\"invoice_id\":null," +
                        "\"created_at\":${q(daysAgo(rnd))}}",
                )
                bump("payments")
            }
            w.write("],")

            // ---- stock_movements ----
            w.write("\"stock_movements\":[")
            for (i in 0 until shape.movements) {
                if (i > 0) w.write(",")
                val p = products[rnd.nextInt(products.size)]
                val qty = if (rnd.nextBoolean()) 1 + rnd.nextInt(50) else -(1 + rnd.nextInt(50))
                w.write(
                    "{" + "\"id\":${q("mv-%05d".format(i))},\"product_id\":${q(p.first)},\"warehouse_id\":null," +
                        "\"qty\":$qty,\"kind\":${q(if (qty > 0) "purchase" else "sale")},\"created_at\":${q(daysAgo(rnd))}}",
                )
                bump("stock_movements")
            }
            w.write("],")

            // ---- جداول البرنامج اللي الـnative مش بيحوّلها لجدول مقروء: لازم تفضل في الملف ----
            w.write("\"expenses\":[")
            for (i in 0 until shape.expenses) {
                if (i > 0) w.write(",")
                w.write(
                    "{" + "\"id\":${q("exp-%04d".format(i))},\"amount\":${round2(1 + rnd.nextDouble() * 900)}," +
                        "\"kind\":\"نقل\",\"created_at\":${q(daysAgo(rnd))}}",
                )
                bump("expenses")
            }
            w.write("],")
            w.write("\"cheques\":[")
            for (i in 0 until shape.cheques) {
                if (i > 0) w.write(",")
                w.write(
                    "{" + "\"id\":${q("chq-%04d".format(i))},\"amount\":${round2(100 + rnd.nextDouble() * 5000)}," +
                        "\"status\":\"open\",\"created_at\":${q(daysAgo(rnd))}}",
                )
                bump("cheques")
            }
            w.write("],")

            // ---- قوايم الأسعار ----
            w.write("\"price_lists\":[")
            for (i in 0 until shape.priceLists) {
                if (i > 0) w.write(",")
                w.write(
                    "{" + "\"id\":${q("pl-%02d".format(i))},\"name\":${q("قايمة ${i + 1}")},\"is_default\":${i == 0}," +
                        "\"created_ms\":${1_790_000_000_000L + i}}",
                )
                bump("price_lists")
            }
            w.write("],")
            w.write("\"price_list_prices\":[")
            var plp = 0
            for (i in 0 until shape.priceLists) {
                for (p in products) {
                    if (plp > 0) w.write(",")
                    w.write(
                        "{" + "\"id\":\"plp-$plp\",\"price_list_id\":${q("pl-%02d".format(i))},\"product_id\":${q(p.first)}," +
                            "\"price\":${round2(p.second * (1 + i * 0.05))}}",
                    )
                    plp++
                    bump("price_list_prices")
                }
            }
            w.write("],")

            // ---- _meta (نفس اللي البرنامج بيكتبه) ----
            val rowsJson = counts.entries.joinToString(",") { "\"${it.key}\":${it.value}" }
            w.write(
                "\"_meta\":{\"version\":1,\"exported_at\":\"2026-12-28T17:28:39.000Z\"," +
                    "\"rows_per_table\":{$rowsJson},\"skipped\":[],\"device\":[],\"missing\":[]}",
            )
            w.write("}")
            w.flush()
        }
    }
}
