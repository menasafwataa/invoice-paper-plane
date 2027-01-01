package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.sql.DriverManager
import java.util.zip.GZIPOutputStream

/**
 * **اختبار التكافؤ**: الحفظ التدريجي لازم يطلّع نفس أرقام الحساب الكامل — بالحرف، صفر فرق.
 *
 * الطريقة: نفس البيانات، وسلسلة عمليات حقيقية (إضافة · تعديل · تغيير طرف · تغيير صنف · حذف ·
 * مرتجع بكاش · سند · تعديل سند · حذف سند). بعد كل عملية بناخد صورة كاملة (كل مستند وكل طرف
 * وكل صنف وكل سند)، وبعدها بنعمل الحساب الكامل وبناخد صورة تانية، وبنقارن. أي فرق واحد
 * بيفشل الاختبار وبيقول اسم العمود والصف.
 *
 * بيشتغل على الـJVM (JDBC) — مش محتاج أندرويد ولا ملف مينا الحقيقي.
 */
class ParityTest {

    private fun openStore(path: String): BackupStore {
        File(path).delete()
        File("$path-wal").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        conn.createStatement().use { st ->
            st.execute("PRAGMA journal_mode=WAL")
            st.execute("PRAGMA synchronous=NORMAL")
        }
        val store = BackupStore(JdbcSql(conn)) { File(path).length() }
        store.createSchema()
        return store
    }

    /** ملف بنفس شكل نسخة التطبيق: أصناف، عملاء، موردين، فواتير، بنود، سندات. */
    private fun generate(path: String, invoices: Int, itemsPerInvoice: Int = 3) {
        val sb = StringBuilder(1 shl 18)
        GZIPOutputStream(FileOutputStream(path), 1 shl 16).bufferedWriter(Charsets.UTF_8).use { w ->
            fun flush() {
                if (sb.length > (1 shl 18)) { w.write(sb.toString()); sb.setLength(0) }
            }
            w.write("{")
            w.write("\"products\":[")
            for (i in 0 until 30) {
                if (i > 0) sb.append(',')
                sb.append("{\"name\":\"صنف $i\",\"code\":\"P$i\",\"sale_price\":${10 + i},\"cost_price\":${5 + i},\"min_qty\":0,\"id\":\"p-$i\",\"created_at\":\"2024-01-01T10:00:00.000Z\",\"qty\":${i % 5}}")
            }
            w.write(sb.toString()); sb.setLength(0)
            w.write("],\"customers\":[")
            for (i in 0 until 12) {
                if (i > 0) sb.append(',')
                sb.append("{\"id\":\"c-$i\",\"name\":\"عميل رقم $i\",\"phone\":\"0100000$i\",\"code\":\"C$i\",\"opening_balance\":${i % 3 * 50},\"created_at\":\"2024-01-01T10:00:00.000Z\"}")
            }
            w.write(sb.toString()); sb.setLength(0)
            w.write("],\"suppliers\":[")
            for (i in 0 until 3) {
                if (i > 0) sb.append(',')
                sb.append("{\"id\":\"s-$i\",\"name\":\"مورد $i\",\"opening_balance\":0,\"created_at\":\"2024-01-01T10:00:00.000Z\"}")
            }
            w.write(sb.toString()); sb.setLength(0)
            w.write("],\"invoices\":[")
            val base = 1_700_000_000_000L
            for (i in 0 until invoices) {
                if (i > 0) sb.append(',')
                val at = java.time.Instant.ofEpochMilli(base + i * 60_000L).toString()
                val type = when {
                    i % 11 == 0 -> "purchase"
                    i % 13 == 0 -> "cash_sale"
                    else -> "credit_sale"
                }
                val party = if (type == "purchase") "s-${i % 3}" else "c-${i % 12}"
                val name = if (type == "purchase") "مورد ${i % 3}" else "عميل رقم ${i % 12}"
                val total = 200 + i % 90
                sb.append("{\"invoice_type\":\"$type\",\"party_id\":\"$party\",\"party_name\":\"$name\",\"subtotal\":$total,\"discount\":0,\"total\":$total,\"paid_amount\":${i % 4 * 30},\"notes\":null,\"created_at\":\"$at\",\"number\":\"${1000 + i}\",\"id\":\"inv-$i\"}")
                flush()
            }
            w.write(sb.toString()); sb.setLength(0)
            w.write("],\"invoice_items\":[")
            var lineId = 0
            for (i in 0 until invoices) {
                for (k in 0 until itemsPerInvoice) {
                    if (lineId > 0) sb.append(',')
                    sb.append("{\"product_id\":\"p-${(i + k) % 30}\",\"product_name\":\"صنف ${(i + k) % 30}\",\"unit\":\"علبة\",\"qty\":${1 + k % 3},\"price\":${10 + k},\"total\":${(1 + k % 3) * (10 + k)},\"unit_cost\":${5 + k},\"invoice_id\":\"inv-$i\",\"id\":\"line-$lineId\",\"created_at\":\"2024-01-01T10:00:00.000Z\"}")
                    lineId++
                    flush()
                }
            }
            w.write(sb.toString()); sb.setLength(0)
            w.write("],\"payments\":[")
            val payCount = invoices / 4
            for (i in 0 until payCount) {
                if (i > 0) sb.append(',')
                val at = java.time.Instant.ofEpochMilli(base + i * 240_000L).toString()
                sb.append("{\"party_type\":\"customer\",\"party_id\":\"c-${i % 12}\",\"party_name\":\"عميل رقم ${i % 12}\",\"amount\":${40 + i % 90},\"method\":\"نقدي\",\"created_at\":\"$at\",\"number\":\"${5000 + i}\",\"id\":\"pay-$i\"}")
                flush()
            }
            w.write(sb.toString()); sb.setLength(0)
            w.write("],\"branches\":[{\"id\":\"b-1\",\"name\":\"الفرع الرئيسي\",\"is_default\":true}],")
            w.write("\"_meta\":{\"version\":4,\"complete\":true},\"_pending\":{\"at\":null,\"invoices\":[],\"writes\":[]}}")
        }
    }

    /** صورة كاملة لكل رقم محسوب — العمود اللي بيتغيّر لازم يبان هنا. */
    private fun snapshot(s: BackupStore): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        fun rows(sql: String, key: (List<Any?>) -> String, fmt: (List<Any?>) -> String) {
            for (r in s.dumpQuery(sql)) out[key(r)] = fmt(r)
        }
        rows(
            "SELECT id, COALESCE(number,''), COALESCE(type,''), COALESCE(party_id,''), COALESCE(party_key,''), " +
                "COALESCE(total,0), COALESCE(paid,0), COALESCE(remaining,-1), COALESCE(paid_shown,-1), COALESCE(overpaid,-1), " +
                "COALESCE(party_effect,0), COALESCE(effect_side,''), COALESCE(kept,1), COALESCE(lines_count,-1), " +
                "COALESCE(lines_sum,-1), COALESCE(previous,-1), COALESCE(balance_after,-1), COALESCE(stock_applied,0) " +
                "FROM invoices ORDER BY id",
            { "فاتورة " + it[0] },
            { r -> r.drop(1).joinToString("|") { v -> num(v) } },
        )
        rows(
            "SELECT id, COALESCE(balance,0), COALESCE(opening_balance,0) FROM parties ORDER BY id",
            { "طرف " + it[0] },
            { r -> r.drop(1).joinToString("|") { v -> num(v) } },
        )
        rows(
            "SELECT id, COALESCE(qty,0), COALESCE(qty_delta,0), COALESCE(qty_on_hand,0), COALESCE(delta_after_count,0), " +
                "COALESCE(count_ms,-1) FROM products ORDER BY id",
            { "صنف " + it[0] },
            { r -> r.drop(1).joinToString("|") { v -> num(v) } },
        )
        rows(
            "SELECT id, COALESCE(party_key,''), COALESCE(voucher_delta,0) FROM payments ORDER BY id",
            { "سند " + it[0] },
            { r -> r.drop(1).joinToString("|") { v -> num(v) } },
        )
        // البلوك المحفوظ على المستند لازم يطابق أعمدة القاعدة (الشاشة والورق والملف رقم واحد).
        for (r in s.dumpQuery(
            "SELECT id, balance_block, COALESCE(previous,0), COALESCE(balance_after,0), COALESCE(paid_shown,0), COALESCE(remaining,0) " +
                "FROM invoices WHERE balance_block IS NOT NULL ORDER BY id",
        )) {
            val block = org.json.JSONObject(r[1] as String)
            val same = Math.abs(block.optDouble("previous", 1e9) - (r[2] as Number).toDouble()) < 0.005 &&
                Math.abs(block.optDouble("current", 1e9) - (r[3] as Number).toDouble()) < 0.005 &&
                Math.abs(block.optDouble("paid", 1e9) - (r[4] as Number).toDouble()) < 0.005 &&
                Math.abs(block.optDouble("remaining", 1e9) - (r[5] as Number).toDouble()) < 0.005
            out["بلوك " + r[0]] = if (same) "مطابق" else "مختلف: $block"
        }
        return out
    }

    private fun num(v: Any?): String = when (v) {
        null -> "null"
        is Double -> String.format(java.util.Locale.US, "%.4f", v)
        is Number -> v.toString()
        else -> v.toString()
    }

    private fun diff(a: Map<String, String>, b: Map<String, String>): List<String> {
        val out = ArrayList<String>()
        for (k in a.keys + b.keys) {
            if (a[k] != b[k]) out.add("$k: تدريجي=${a[k]} كامل=${b[k]}")
        }
        return out
    }

    /** العمليات اللي بتغيّر أرقام: كل واحدة بتتقاس لوحدها وبعدين بالتراكم. */
    private fun sequence(s: BackupStore, steps: MutableList<Pair<String, () -> Unit>>) {
        val party = s.partiesPage(0, 1, "customer", null).first()
        val other = s.partiesPage(1, 1, "customer", null).first()
        val supplier = s.partiesPage(0, 1, "supplier", null).first()
        val item = s.itemsPage(0, 1, null).first()
        val item2 = s.itemsPage(1, 1, null).first()
        val existing = s.pageInvoices(0, 1, null).first()
        var newId: String? = null
        var returnId: String? = null
        var voucherId: String? = null

        steps.add("إضافة فاتورة آجلة" to {
            newId = s.saveInvoice(
                BackupStore.InvoiceDraft(
                    type = "credit_sale", partyId = party.id, partyName = party.name,
                    createdAt = java.time.Instant.now().toString(),
                    lines = listOf(BackupStore.DraftLine(item.id, item.name, item.unit, qty = 3.0, price = 41.25)),
                    paid = 50.0,
                ),
            )
        })
        steps.add("تعديل بنودها" to {
            s.updateInvoice(
                newId!!,
                BackupStore.InvoiceDraft(
                    type = "credit_sale", partyId = party.id, partyName = party.name,
                    createdAt = java.time.Instant.now().toString(),
                    lines = listOf(BackupStore.DraftLine(item.id, item.name, item.unit, qty = 5.0, price = 41.25)),
                    paid = 60.0,
                ),
            )
        })
        steps.add("تغيير طرفها لعميل تاني" to {
            s.updateInvoice(
                newId!!,
                BackupStore.InvoiceDraft(
                    type = "credit_sale", partyId = other.id, partyName = other.name,
                    createdAt = java.time.Instant.now().toString(),
                    lines = listOf(BackupStore.DraftLine(item.id, item.name, item.unit, qty = 5.0, price = 41.25)),
                    paid = 60.0,
                ),
            )
        })
        steps.add("تغيير صنف البند" to {
            s.updateInvoice(
                newId!!,
                BackupStore.InvoiceDraft(
                    type = "credit_sale", partyId = other.id, partyName = other.name,
                    createdAt = java.time.Instant.now().toString(),
                    lines = listOf(BackupStore.DraftLine(item2.id, item2.name, item2.unit, qty = 2.0, price = 70.0)),
                    paid = 60.0,
                ),
            )
        })
        steps.add("تغيير النوع لمشتريات (مورد)" to {
            s.updateInvoice(
                newId!!,
                BackupStore.InvoiceDraft(
                    type = "purchase", partyId = supplier.id, partyName = supplier.name,
                    createdAt = java.time.Instant.now().toString(),
                    lines = listOf(BackupStore.DraftLine(item2.id, item2.name, item2.unit, qty = 4.0, price = 70.0)),
                    paid = 100.0,
                ),
            )
        })
        steps.add("فاتورة نقدية بلا طرف" to {
            s.saveInvoice(
                BackupStore.InvoiceDraft(
                    type = "cash_sale", partyId = null, partyName = "",
                    createdAt = java.time.Instant.now().toString(),
                    lines = listOf(BackupStore.DraftLine(item.id, item.name, item.unit, qty = 2.0, price = 30.0)),
                    paid = 60.0, paymentRecorded = true,
                ),
            )
        })
        steps.add("تعديل فاتورة قديمة مستوردة (بدون كارت صنف)" to {
            s.updateInvoice(
                existing.id,
                BackupStore.InvoiceDraft(
                    type = "credit_sale", partyId = party.id, partyName = party.name,
                    createdAt = java.time.Instant.now().toString(),
                    lines = listOf(
                        BackupStore.DraftLine(item.id, item.name, item.unit, qty = 1.0, price = 15.0),
                        BackupStore.DraftLine(null, "صنف بلا كارت", null, qty = 2.0, price = 20.0),
                    ),
                    paid = 10.0,
                ),
            )
        })
        steps.add("سند قبض" to {
            voucherId = s.saveVoucher(
                BackupStore.VoucherDraft(
                    partyType = "customer", partyId = party.id, amount = 120.0, method = "نقدي",
                    createdAt = java.time.Instant.now().toString(),
                ),
            )
        })
        steps.add("تعديل السند" to {
            s.updateVoucher(
                voucherId!!,
                BackupStore.VoucherDraft(
                    partyType = "customer", partyId = party.id, amount = 75.0, method = "نقدي",
                    createdAt = java.time.Instant.now().toString(),
                ),
            )
        })
        steps.add("مرتجع بيع بكاش على فاتورة" to {
            returnId = s.saveInvoice(
                BackupStore.InvoiceDraft(
                    type = "sale_return", partyId = party.id, partyName = party.name,
                    createdAt = java.time.Instant.now().toString(),
                    lines = listOf(BackupStore.DraftLine(item.id, item.name, item.unit, qty = 1.0, price = 41.25)),
                    refundCash = 41.25, refInvoiceId = newId,
                ),
            )
        })
        steps.add("حذف المرتجع" to {
            s.deleteInvoice(returnId!!)
        })
        steps.add("حذف السند" to {
            s.deleteVoucher(voucherId!!)
        })
        steps.add("حذف الفاتورة" to {
            s.deleteInvoice(newId!!)
        })
    }

    private fun assertParity(label: String, fast: Map<String, String>, full: Map<String, String>) {
        val d = diff(fast, full)
        assertEquals("$label — ${d.size} فرق:\n" + d.take(40).joinToString("\n"), 0, d.size)
    }

    @Test
    fun every_step_leaves_the_same_numbers_as_the_full_recompute() {
        val dir = File("/tmp/parity").apply { mkdirs() }
        val gz = File(dir, "parity.json.gz")
        generate(gz.path, 400)
        val store = openStore(File(dir, "parity.db").path)
        FileInputStream(gz).use { store.importBackup(it) }
        assertEquals("٢٥٦ مستند مستورد", 400, store.countInvoices())

        val steps = ArrayList<Pair<String, () -> Unit>>()
        sequence(store, steps)
        for ((name, op) in steps) {
            op()
            val fast = snapshot(store)
            store.recomputeAll()
            val full = snapshot(store)
            assertParity(name, fast, full)
        }
    }

    /** **إعادة الحساب بالدفعات = إعادة الحساب الكامل**: نفس الأرقام بالحرف. */
    @Test
    fun chunked_recompute_matches_the_full_recompute() {
        val dir = File("/tmp/parity3").apply { mkdirs() }
        val gz = File(dir, "parity.json.gz")
        generate(gz.path, 400)
        val store = openStore(File(dir, "parity.db").path)
        FileInputStream(gz).use { store.importBackup(it) }

        val steps = ArrayList<Pair<String, () -> Unit>>()
        sequence(store, steps)
        for ((_, op) in steps) op()
        val fast = snapshot(store)
        var calls = 0
        store.recomputeAllChunked { _, _ -> calls++ }
        assertTrue("الدفعات بتقول تقدّمها", calls > 0)
        assertParity("إعادة الحساب بالدفعات", fast, snapshot(store))
    }

    @Test
    fun the_whole_chain_without_any_full_pass_still_matches() {
        val dir = File("/tmp/parity2").apply { mkdirs() }
        val gz = File(dir, "parity.json.gz")
        generate(gz.path, 400)
        val store = openStore(File(dir, "parity.db").path)
        FileInputStream(gz).use { store.importBackup(it) }

        val steps = ArrayList<Pair<String, () -> Unit>>()
        sequence(store, steps)
        for ((_, op) in steps) op()
        val fast = snapshot(store)
        store.recomputeAll()
        assertParity("السلسلة كلها مرة واحدة", fast, snapshot(store))
        assertTrue("فيه فواتير بلا طرف", fast.keys.any { it.startsWith("فاتورة") })
    }
}
