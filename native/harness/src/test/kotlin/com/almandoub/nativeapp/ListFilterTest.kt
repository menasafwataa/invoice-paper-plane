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
 * **فلترة وترتيب القوايم في SQL**: الترتيب على كل النتائج مش على الصفحة، والفلتر المركّب
 * بيرجّع نفس الصفوف اللي الفلترة اليدوية بترجّعها، والنتيجة ما بتتغيّرش لما تضيف مستند برّه الفلتر.
 */
class ListFilterTest {

    private fun open(): BackupStore {
        val dir = File("/tmp/listfilter").apply { mkdirs() }
        val gz = File(dir, "data.json.gz")
        generate(gz.path)
        val db = File(dir, "list.db")
        db.delete(); File(db.path + "-wal").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:${db.path}")
        conn.createStatement().use { it.execute("PRAGMA journal_mode=WAL") }
        val store = BackupStore(JdbcSql(conn)) { db.length() }
        store.createSchema()
        store.markSchemaReady()
        FileInputStream(gz).use { store.importBackup(it) }
        return store
    }

    /** ٢٠٠ فاتورة على ٤ أيام، نوعين، ومدفوع/آجل — نفس شكل قاعدة التطبيق. */
    private fun generate(path: String) {
        val sb = StringBuilder()
        GZIPOutputStream(FileOutputStream(path), 1 shl 16).bufferedWriter(Charsets.UTF_8).use { w ->
            w.write("{")
            w.write("\"products\":[")
            for (i in 0 until 5) {
                if (i > 0) sb.append(',')
                sb.append("{\"name\":\"صنف $i\",\"code\":\"P$i\",\"sale_price\":${10 + i},\"cost_price\":5,\"min_qty\":0,\"id\":\"p-$i\",\"created_at\":\"2024-01-01T10:00:00.000Z\",\"qty\":${i % 3}}")
            }
            w.write(sb.toString()); sb.setLength(0)
            w.write("],\"customers\":[")
            for (i in 0 until 6) {
                if (i > 0) sb.append(',')
                sb.append("{\"id\":\"c-$i\",\"name\":\"عميل ${(65 + i).toChar()} $i\",\"phone\":\"010$i\",\"code\":\"C$i\",\"opening_balance\":0,\"created_at\":\"2024-01-01T10:00:00.000Z\"}")
            }
            w.write(sb.toString()); sb.setLength(0)
            w.write("],\"suppliers\":[],\"invoices\":[")
            val days = listOf("2024-03-01", "2024-03-02", "2024-03-03", "2024-03-04")
            for (i in 0 until 200) {
                if (i > 0) sb.append(',')
                val day = days[i % days.size]
                val type = if (i % 7 == 0) "purchase" else if (i % 5 == 0) "cash_sale" else "credit_sale"
                val party = if (type == "purchase") "s-0" else "c-${i % 6}"
                val total = 100 + i
                val paid = if (i % 3 == 0) total else i % 40
                sb.append("{\"invoice_type\":\"$type\",\"party_id\":\"$party\",\"party_name\":\"طرف $party\",\"subtotal\":$total,\"discount\":0,\"total\":$total,\"paid_amount\":$paid,\"notes\":null,\"created_at\":\"${day}T10:00:00.000Z\",\"number\":\"${1000 + i}\",\"id\":\"inv-$i\"}")
            }
            w.write(sb.toString()); sb.setLength(0)
            w.write("],\"invoice_items\":[")
            for (i in 0 until 200) {
                if (i > 0) sb.append(',')
                sb.append("{\"product_id\":\"p-${i % 5}\",\"product_name\":\"صنف ${i % 5}\",\"unit\":\"علبة\",\"qty\":1,\"price\":100,\"total\":100,\"unit_cost\":50,\"invoice_id\":\"inv-$i\",\"id\":\"line-$i\",\"created_at\":\"2024-03-01T10:00:00.000Z\"}")
            }
            w.write(sb.toString()); sb.setLength(0)
            w.write("],\"payments\":[],")
            w.write("\"branches\":[{\"id\":\"b-1\",\"name\":\"الفرع الرئيسي\",\"is_default\":true}],")
            w.write("\"_meta\":{\"version\":4,\"complete\":true},\"_pending\":{\"at\":null,\"invoices\":[],\"writes\":[]}}")
        }
    }

    private fun all(s: BackupStore, f: BackupStore.InvoiceFilter): List<String> {
        val out = ArrayList<String>()
        var offset = 0
        while (true) {
            val page = s.pageInvoicesFiltered(offset, 40, f)
            out.addAll(page.map { it.id })
            if (page.size < 40) break
            offset += page.size
        }
        return out
    }

    @Test
    fun sorting_covers_every_result_not_only_the_page() {
        val s = open()
        val byAmount = all(s, BackupStore.InvoiceFilter(sort = "amount_desc"))
        val expected = s.pageInvoices(0, 1000, null).map { it.id }
            .sortedByDescending { id -> s.pageInvoices(0, 1000, null).first { it.id == id }.total }
        assertEquals("الترتيب على كل النتائج", expected, byAmount)
        assertTrue("فيه أكتر من صفحة", byAmount.size > 40)
    }

    @Test
    fun a_composite_filter_matches_a_hand_filter() {
        val s = open()
        val f = BackupStore.InvoiceFilter(
            fromDay = "2024-03-02", toDay = "2024-03-03",
            types = listOf("credit_sale"), status = "credit",
        )
        val got = all(s, f)
        val expected = s.pageInvoices(0, 1000, null).filter { row ->
            val d = s.invoiceDetail(row.id)!!
            val day = d.createdAt.substring(0, 10)
            day >= "2024-03-02" && day <= "2024-03-03" && d.type == "credit_sale" && (d.remaining ?: 0.0) > 0.004
        }.map { it.id }
        assertEquals("الفلتر المركّب", expected.sorted(), got.sorted())
        assertEquals("العدّاد", got.size, s.countInvoicesFiltered(f))
    }

    @Test
    fun every_sort_option_returns_the_same_rows() {
        val s = open()
        val sorts = listOf("date_desc", "date_asc", "amount_desc", "amount_asc", "name_asc", "name_desc", "number_desc", "number_asc")
        val baseline = all(s, BackupStore.InvoiceFilter(sort = "date_desc")).sorted()
        for (sort in sorts) {
            assertEquals("الترتيب $sort بيرجّع نفس الصفوف", baseline, all(s, BackupStore.InvoiceFilter(sort = sort)).sorted())
        }
        // واتجاهين على نفس العمود لازم يبقوا معكوسين
        assertEquals(
            "المبلغ تنازلي = عكس تصاعدي",
            all(s, BackupStore.InvoiceFilter(sort = "amount_desc")).reversed(),
            all(s, BackupStore.InvoiceFilter(sort = "amount_asc")),
        )
    }

    @Test
    fun the_filter_result_does_not_change_when_a_new_invoice_is_added_outside_it() {
        val s = open()
        val f = BackupStore.InvoiceFilter(fromDay = "2024-03-01", toDay = "2024-03-02", sort = "date_desc")
        val before = all(s, f)
        val party = s.partiesPage(0, 1, "customer", null).first()
        val item = s.itemsPage(0, 1, null).first()
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party.id, partyName = party.name,
                createdAt = java.time.Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(item.id, item.name, item.unit, qty = 1.0, price = 50.0)),
            ),
        )
        assertEquals("نفس النتيجة بعد إضافة فاتورة برّه الفلتر", before, all(s, f))
    }

    @Test
    fun the_filter_survives_a_save_and_restore_as_json() {
        val f = BackupStore.InvoiceFilter(
            query = "عميل", fromDay = "2024-03-01", toDay = "2024-03-04",
            types = listOf("credit_sale", "sale_return"), partyId = "c-2",
            status = "credit", overdueDay = "2024-02-01", sort = "amount_desc",
        )
        val back = BackupStore.InvoiceFilter.fromJson(f.toJson())
        assertEquals("الفلتر رجع زي ما هو", f, back)
        assertEquals("فلتر فاضي", BackupStore.InvoiceFilter(), BackupStore.InvoiceFilter.fromJson(null))
        assertEquals("نص بايظ", BackupStore.InvoiceFilter(), BackupStore.InvoiceFilter.fromJson("{لخبطه"))
    }

    @Test
    fun parties_and_items_lists_filter_and_sort_in_sql() {
        val s = open()
        val byName = s.pagePartiesFiltered(0, 100, BackupStore.PartyFilter(sort = "name_asc"))
        assertEquals("الأطراف بالاسم", byName.map { it.name }.sorted(), byName.map { it.name })
        val byBalance = s.pagePartiesFiltered(0, 100, BackupStore.PartyFilter(sort = "balance_desc"))
        assertEquals("الأكبر مديونية فوق", byBalance.map { it.balance }.sortedDescending(), byBalance.map { it.balance })
        assertTrue("عدّاد الأطراف", s.countPartiesFiltered(BackupStore.PartyFilter()) >= byName.size)

        val itemsByName = s.pageItemsFiltered(0, 100, BackupStore.ItemFilter(sort = "name_asc"))
        assertEquals("الأصناف بالاسم", itemsByName.map { it.name }.sorted(), itemsByName.map { it.name })
        val low = s.pageItemsFiltered(0, 100, BackupStore.ItemFilter(status = "low"))
        assertTrue("حد الطلب ما بيجيبش أصناف مالها حد", low.all { it.minQty > 0 && it.onHand <= it.minQty })
    }

    /** **فلتر الطرف جوه قايمة الفواتير**: بيرجّع فواتير الطرف بس، والعدّاد مطابق،
     *  وبيندمج مع فلتر التاريخ (تقاطع مش «أي واحد فيهم»)، والفلتر بيتحفظ ويرجع. */
    @Test
    fun invoice_list_filters_by_party_and_combines_with_date() {
        val s = open()
        val party = "c-2"
        val f = BackupStore.InvoiceFilter(partyId = party)
        val rows = s.pageInvoicesFiltered(0, 500, f)
        assertTrue("في فواتير للطرف", rows.isNotEmpty())
        assertTrue("كلها لنفس الطرف", rows.all { it.partyName == "طرف $party" })
        assertEquals("عدّاد الطرف = طول القايمة", rows.size, s.countInvoicesFiltered(f))

        val combo = BackupStore.InvoiceFilter(partyId = party, fromDay = "2024-03-02", toDay = "2024-03-02")
        val comboRows = s.pageInvoicesFiltered(0, 500, combo)
        assertTrue("المركّب جزء من فلتر الطرف", rows.map { it.id }.containsAll(comboRows.map { it.id }))
        assertTrue("كل صف في المركّب لنفس الطرف", comboRows.all { it.partyName == "طرف $party" })
        assertEquals("عدّاد المركّب مظبوط", comboRows.size, s.countInvoicesFiltered(combo))
        assertTrue("فلتر تاريخ تاني بيغيّر النتيجة", comboRows.size <= rows.size)

        val back = BackupStore.InvoiceFilter.fromJson(f.toJson())
        assertEquals("الطرف محفوظ ويرجع", party, back.partyId)
    }
}
