package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **مجموع المخازن = إجمالي الشركة بالحرف** (قرار مينا، ١ يناير ٢٠٢٧).
 *
 * الأصناف بتتوزّع على المخازن بكسور (نص كيلو · تلتة)، وكل صف في الشاشة بيتقرّب لقرشين. لو
 * الإجمالي اتقرّب لوحده، الشاشة بتعرض رقم مش مطابق لمجموع الصفوف اللي تحته. الإصلاح: الإجمالي
 * **مجموع المخازن** — مصدر واحد.
 */
class WarehouseTotalRoundingTest {

    private class Bench(val sql: Sql, val store: BackupStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-wh-round", ".db")
        file.delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        conn.createStatement().use {
            it.execute("PRAGMA journal_mode=WAL")
            it.execute("PRAGMA synchronous=NORMAL")
        }
        val sql = TestSql(conn)
        val store = BackupStore(sql) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return Bench(sql, store)
    }

    @Test
    fun warehouse_totals_add_up_to_the_company_total_with_fractions() {
        val b = bench()
        val main = java.util.UUID.randomUUID().toString()
        val other = java.util.UUID.randomUUID().toString()
        val ws = WarehouseStore(b.sql, b.store)
        assertNull(ws.saveWarehouse("المخزن الرئيسي", WarehouseStore.MAIN, null, main))
        assertNull(ws.saveWarehouse("فرع تاني", WarehouseStore.VEHICLE, null, other))

        // صنف بكمية بكسر (كيلو) — ده اللي بيطلع فروق القرش.
        val item = b.store.saveItem(
            BackupStore.ItemDraft(name = "سكر", unit = "كيلو", salePrice = 40.0, costPrice = 30.0, qty = 10.005),
        )
        val refusal = ws.requestTransfer(WarehouseStore.TransferDraft(main, other, item, 0.333), "u1")
        println("REFUSAL=" + refusal)
        assertNull("التحويل مرفوض: " + refusal, refusal)
        val id = ws.transfers(null, 0, 10).first().id
        val done = ws.executeTransfer(id, "2027-01-07T08:00:00Z")
        println("EXEC=" + done)

        var sum = 0.0
        for (w in ws.warehouses()) {
            val t = ws.warehouseTotal(w.id)
            // كل صف معروض بيتقرّب لقرشين — ده اللي المستخدم شايفه.
            assertEquals("صف مقرّب لقرشين", Math.round(t * 100.0) / 100.0, t, 0.0000001)
            sum += t
        }
        assertEquals("مجموع الصفوف = الإجمالي بالحرف", ws.companyTotal(), sum, 0.0000001)
    }

    @Test
    fun whole_quantities_still_match_the_items_total() {
        val b = bench()
        val main = java.util.UUID.randomUUID().toString()
        val ws = WarehouseStore(b.sql, b.store)
        assertNull(ws.saveWarehouse("المخزن الرئيسي", WarehouseStore.MAIN, null, main))
        val item = b.store.saveItem(
            BackupStore.ItemDraft(name = "شاي", unit = "قطعة", salePrice = 100.0, costPrice = 60.0, qty = 100.0),
        )
        assertEquals("إجمالي الشركة = رصيد الصنف", 100.0, ws.companyTotal(), 0.001)
        assertEquals("إجمالي المخزن", 100.0, ws.warehouseTotal(main), 0.001)
        assertEquals("الصنف موجود", 100.0, b.store.itemsPage(0, 100).first { it.id == item }.onHand, 0.001)
    }
}
