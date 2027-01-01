package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.sql.DriverManager

/**
 * **المخازن والتحويل على قاعدة حقيقية.**
 *
 * الحرّاس (قواعد مينا):
 * ١. **التحويل بين المخازن بيحافظ على إجمالي كمية الشركة بالحرف.**
 * ٢. مفيش رصيد بيتغيّر من غير حركة: كل تحويل بيكتب حركتين في `stock_movements`.
 * ٣. الطلب قبل التنفيذ، والتنفيذ مرة واحدة، والمصدر لازم يكون فيه الكمية.
 * ٤. مخزن فيه رصيد ما بيتحذفش، والنسخة الاحتياطية بتحمل المخازن والأرصدة والتحويلات.
 */
class WarehousesTest {

    private class Bench(val file: File, val sql: Sql, val store: BackupStore, var warehouses: WarehouseStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-warehouses", ".db")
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
        return Bench(file, sql, store, WarehouseStore(sql, store))
    }

    private fun product(b: Bench, name: String, qty: Double): BackupStore.ItemRow {
        b.store.saveItem(BackupStore.ItemDraft(name = name, unit = "قطعة", salePrice = 100.0, costPrice = 60.0, qty = qty))
        return b.store.itemsPage(0, 50, name).first { it.name == name }
    }

    /** رصيد افتتاحي في مخزن — نفس اللي بيحصل عند استيراد `product_stock`. */
    private fun seed(b: Bench, warehouseId: String, productId: String, qty: Double) {
        val o = org.json.JSONObject()
        o.put("id", productId + "@" + warehouseId)
        o.put("product_id", productId)
        o.put("warehouse_id", warehouseId)
        o.put("qty", qty)
        b.store.sql.exec(
            "INSERT OR REPLACE INTO chunks(tbl, seq, rows, data) VALUES('product_stock', (SELECT COALESCE(MAX(seq),-1)+1 FROM chunks WHERE tbl='product_stock'), 1, ?)",
            listOf(gzip(o.toString())),
        )
    }

    private fun gzip(text: String): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        java.util.zip.GZIPOutputStream(out, 1 shl 15).use { it.write(text.toByteArray(Charsets.UTF_8)) }
        return out.toByteArray()
    }

    private fun withStock(b: Bench): Triple<WarehouseStore, String, String> {
        val store = WarehouseStore(b.sql, b.store)
        val mainId = java.util.UUID.randomUUID().toString()
        val vanId = java.util.UUID.randomUUID().toString()
        assertNull(store.saveWarehouse("المخزن الرئيسي", WarehouseStore.MAIN, null, mainId))
        assertNull(store.saveWarehouse("عربية المندوب", WarehouseStore.VEHICLE, null, vanId))
        return Triple(store, mainId, vanId)
    }

    @Test
    fun a_transfer_moves_stock_between_warehouses_and_keeps_the_company_total() {
        val b = bench()
        val p = product(b, "صنف التحويل", 40.0)
        val (store, main, van) = withStock(b)
        seed(b, main, p.id, 40.0)
        seed(b, van, p.id, 0.0)
        val stores = WarehouseStore(b.sql, b.store)
        assertEquals(40.0, stores.companyTotal(), 0.001)

        val t = java.util.UUID.randomUUID().toString()
        assertNull(stores.requestTransfer(WarehouseStore.TransferDraft(main, van, p.id, 15.0, "تحميل العربية"), t))
        // **الطلب لوحده مش بيحرّك رصيد**
        assertEquals(40.0, stores.stockOf(p.id, main), 0.001)
        assertEquals(0.0, stores.stockOf(p.id, van), 0.001)

        assertNull(stores.executeTransfer(t, "2027-01-07T08:00:00Z"))
        assertEquals(25.0, stores.stockOf(p.id, main), 0.001)
        assertEquals(15.0, stores.stockOf(p.id, van), 0.001)
        // **إجمالي الشركة زي ما هو بالحرف** — ده اللي مينا بيقيسه
        assertEquals(40.0, stores.companyTotal(), 0.001)
        // ورصيد الصنف نفسه (إجمالي الشركة) ما اتلمسش
        assertEquals(40.0, b.store.itemsPage(0, 50, p.name).first().onHand, 0.001)

        // حركتين مسجّلتين للتحويل
        val movements = stores.movements(p.id)
        assertEquals(2, movements.size)
        assertTrue(movements.any { it.second == -15.0 })
        assertTrue(movements.any { it.second == 15.0 })
        assertEquals(WarehouseStore.DONE, stores.transfer(t)!!.status)
        assertEquals("اتنفّذ", stores.transfer(t)!!.statusLabel)
    }

    @Test
    fun a_transfer_is_executed_once_and_needs_the_quantity_in_the_source() {
        val b = bench()
        val p = product(b, "صنف النقص", 5.0)
        val (store, main, van) = withStock(b)
        seed(b, main, p.id, 5.0)
        val stores = WarehouseStore(b.sql, b.store)

        val big = java.util.UUID.randomUUID().toString()
        assertNull(stores.requestTransfer(WarehouseStore.TransferDraft(main, van, p.id, 50.0), big))
        val refused = stores.executeTransfer(big)
        assertNotNull("المصدر فيه ٥ بس", refused)
        assertEquals(5.0, stores.stockOf(p.id, main), 0.001)
        assertEquals(0.0, stores.stockOf(p.id, van), 0.001)

        val ok = java.util.UUID.randomUUID().toString()
        assertNull(stores.requestTransfer(WarehouseStore.TransferDraft(main, van, p.id, 5.0), ok))
        assertNull(stores.executeTransfer(ok))
        assertEquals(0.0, stores.stockOf(p.id, main), 0.001)
        assertEquals(5.0, stores.stockOf(p.id, van), 0.001)
        // التنفيذ التاني مرفوض
        assertNotNull(stores.executeTransfer(ok))
        assertEquals(5.0, stores.stockOf(p.id, van), 0.001)
        assertEquals(5.0, stores.companyTotal(), 0.001)
    }

    @Test
    fun a_cancelled_request_never_moves_stock() {
        val b = bench()
        val p = product(b, "صنف الإلغاء", 10.0)
        val (store, main, van) = withStock(b)
        seed(b, main, p.id, 10.0)
        val stores = WarehouseStore(b.sql, b.store)
        val t = java.util.UUID.randomUUID().toString()
        stores.requestTransfer(WarehouseStore.TransferDraft(main, van, p.id, 4.0), t)
        assertNull(stores.cancelTransfer(t))
        assertNotNull(stores.executeTransfer(t))
        assertEquals(10.0, stores.stockOf(p.id, main), 0.001)
        assertEquals(WarehouseStore.CANCELLED, stores.transfer(t)!!.status)
        assertEquals("ملغي", stores.transfer(t)!!.statusLabel)
        assertEquals(1, stores.transferCount(WarehouseStore.CANCELLED))
    }

    @Test
    fun one_warehouse_is_a_complete_setup_and_bad_input_is_refused() {
        val b = bench()
        val store = WarehouseStore(b.sql, b.store)
        val only = java.util.UUID.randomUUID().toString()
        assertNull(store.saveWarehouse("المخزن الرئيسي", WarehouseStore.MAIN, null, only))
        assertEquals(1, store.warehouses().size)
        assertEquals("مخزن", store.warehouses().single().kindLabel)
        // نفس الاسم مرفوض
        assertNotNull(store.saveWarehouse("المخزن الرئيسي"))
        // التحويل لنفس المخزن مرفوض
        val p = product(b, "صنف مخزن واحد", 3.0)
        assertNotNull(store.requestTransfer(WarehouseStore.TransferDraft(only, only, p.id, 1.0)))
        // كمية صفر مرفوضة
        val other = java.util.UUID.randomUUID().toString()
        store.saveWarehouse("فرع تاني", WarehouseStore.MAIN, null, other)
        assertNotNull(store.requestTransfer(WarehouseStore.TransferDraft(only, other, p.id, 0.0)))
    }

    @Test
    fun a_warehouse_with_stock_is_not_deleted() {
        val b = bench()
        val p = product(b, "صنف الحذف", 7.0)
        val (store, main, van) = withStock(b)
        seed(b, main, p.id, 7.0)
        val stores = WarehouseStore(b.sql, b.store)
        assertNotNull(stores.deleteWarehouse(main))
        assertNull(stores.deleteWarehouse(van))
        assertEquals(1, stores.warehouses().size)
    }

    @Test
    fun warehouses_stock_and_transfers_survive_the_backup_roundtrip() {
        val b = bench()
        val p = product(b, "صنف النسخة", 12.0)
        val (store, main, van) = withStock(b)
        seed(b, main, p.id, 12.0)
        val stores = WarehouseStore(b.sql, b.store)
        val t = java.util.UUID.randomUUID().toString()
        stores.requestTransfer(WarehouseStore.TransferDraft(main, van, p.id, 2.0, "نسخة"), t)
        stores.executeTransfer(t, "2027-01-08T09:00:00Z")

        val out = File.createTempFile("almandoub-warehouses-backup", ".json.gz")
        FileOutputStream(out).use { b.store.exportBackup(it) }

        val fresh = bench()
        FileInputStream(out).use { fresh.store.importBackup(it) }
        val after = WarehouseStore(fresh.sql, fresh.store)
        assertEquals(2, after.warehouses().size)
        assertEquals(10.0, after.stockOf(p.id, main), 0.001)
        assertEquals(2.0, after.stockOf(p.id, van), 0.001)
        assertEquals(12.0, after.companyTotal(), 0.001)
        assertEquals(1, after.transferCount(WarehouseStore.DONE))
        assertEquals("اتنفّذ", after.transfer(t)!!.statusLabel)
    }
}
