package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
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
 * ١. **رصيد المخزن مشتق، مش مخزّن**: مجموع أرصدة المخازن لصنف = رصيد الصنف اللي شاشة المخزون
 *    بتقراه، بالحرف، بعد أي عملية (بيع · مرتجع · جرد · تحويل).
 * ٢. **التحويل بين المخازن بيحافظ على إجمالي الشركة بالحرف**، ومش بيلمس رصيد الصنف.
 * ٣. مفيش رصيد بيتغيّر من غير حركة: كل تحويل بيكتب حركتين في `stock_movements`.
 * ٤. الطلب قبل التنفيذ، والتنفيذ مرة واحدة، والمصدر لازم يكون فيه الكمية.
 * ٥. مخزن فيه رصيد ما بيتحذفش، والنسخة الاحتياطية بتحمل المخازن والحركات والتحويلات.
 */
class WarehousesTest {

    private class Bench(val file: File, val sql: Sql, val store: BackupStore)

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
        return Bench(file, sql, store)
    }

    private fun warehouse(b: Bench, name: String, kind: String = WarehouseStore.MAIN): String {
        val id = java.util.UUID.randomUUID().toString()
        assertNull(WarehouseStore(b.sql, b.store).saveWarehouse(name, kind, null, id))
        return id
    }

    private fun item(b: Bench, name: String, qty: Double): String =
        b.store.saveItem(BackupStore.ItemDraft(name = name, unit = "قطعة", salePrice = 100.0, costPrice = 60.0, qty = qty))

    private fun customer(b: Bench, name: String = "عميل"): String {
        b.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = name))
        return b.store.dumpQuery("SELECT id FROM parties WHERE name = ?", listOf(name)).first()[0] as String
    }

    private fun supplier(b: Bench, name: String = "مورد"): String {
        b.store.saveParty(BackupStore.PartyDraft(kind = "supplier", name = name))
        return b.store.dumpQuery("SELECT id FROM parties WHERE name = ?", listOf(name)).first()[0] as String
    }

    private fun document(
        b: Bench,
        party: String,
        productId: String,
        productName: String,
        qty: Double,
        type: String = "credit_sale",
        day: String = "2027-01-05",
    ): String = b.store.saveInvoice(
        BackupStore.InvoiceDraft(
            type = type,
            partyId = party,
            partyName = "عميل",
            createdAt = day + "T10:00:00Z",
            lines = listOf(
                BackupStore.DraftLine(productId = productId, productName = productName, unit = "قطعة", qty = qty, price = 100.0),
            ),
            paid = 0.0,
            paymentRecorded = false,
        ),
    )

    private fun onHand(b: Bench, id: String): Double =
        b.store.itemsPage(0, 100).first { it.id == id }.onHand

    private fun sumOfWarehouses(store: WarehouseStore, productId: String): Double =
        store.stockByWarehouse(productId).values.sum()

    private fun transfer(store: WarehouseStore, from: String, to: String, productId: String, qty: Double): String? {
        val id = java.util.UUID.randomUUID().toString()
        val refused = store.requestTransfer(WarehouseStore.TransferDraft(from, to, productId, qty), id)
        if (refused != null) return refused
        return store.executeTransfer(id, "2027-01-07T08:00:00Z")
    }

    // ---------------------------------------------------------------- العيب اللي اتصلح

    /**
     * **العيب**: شاشة المخزون بتقول ١٠٠ وشاشة المخازن بتقول ٠، والتحويل بيرجع
     * «المخزن المصدر فيه 0 بس». الرصيد مكانش بيتكتب في `product_stock` أصلًا.
     */
    @Test
    fun a_warehouse_shows_the_item_balance_instead_of_zero() {
        val b = bench()
        val main = warehouse(b, "المخزن الرئيسي")
        val p = item(b, "شاي", 100.0)
        val store = WarehouseStore(b.sql, b.store)

        // أول مخزن بيستقبل الرصيد الحالي كله كرصيد افتتاحي — من غير أي خطوة ترحيل
        assertEquals("إجمالي الشركة", 100.0, store.companyTotal(), 0.001)
        assertEquals("رصيد المخزن", 100.0, store.stockOf(p, main), 0.001)
        assertEquals("إجمالي المخزن", 100.0, store.warehouseTotal(main), 0.001)
        assertEquals("الصنف بيبان في الشاشة", "شاي", store.stockPage(main).single().productName)
        assertEquals("عدد أصناف المخزن", 1, store.stockCount(main))
        // نفس رقم شاشة المخزون بالحرف
        assertEquals(onHand(b, p), store.companyTotal(), 0.001)
    }

    /** ١٠٠ في مخزن واحد ← تحويل ٣٠ ← ٧٠ و٣٠ والإجمالي ١٠٠. */
    @Test
    fun a_transfer_of_30_leaves_70_and_30_and_the_total_at_100() {
        val b = bench()
        val main = warehouse(b, "المخزن الرئيسي")
        val van = warehouse(b, "عربية المندوب", WarehouseStore.VEHICLE)
        val p = item(b, "شاي", 100.0)
        val store = WarehouseStore(b.sql, b.store)

        assertNull(transfer(store, main, van, p, 30.0))

        assertEquals("المصدر", 70.0, store.stockOf(p, main), 0.001)
        assertEquals("المستلم", 30.0, store.stockOf(p, van), 0.001)
        assertEquals("إجمالي الشركة ما اتغيّرش", 100.0, store.companyTotal(), 0.001)
        assertEquals("إجمالي المصدر", 70.0, store.warehouseTotal(main), 0.001)
        assertEquals("إجمالي المستلم", 30.0, store.warehouseTotal(van), 0.001)
        assertEquals("رصيد الصنف نفسه ما اتلمسش", 100.0, onHand(b, p), 0.001)
        assertEquals("مجموع المخازن = رصيد الصنف", 100.0, sumOfWarehouses(store, p), 0.001)

        // حركتين مسجّلتين للتحويل
        val movements = store.movements(p)
        assertEquals(2, movements.size)
        assertTrue(movements.any { it.second == -30.0 })
        assertTrue(movements.any { it.second == 30.0 })
    }

    /** بيع ١٠ ← الإجمالي ٩٠ والمخزن ينقص ١٠، في نفس الحفظ. */
    @Test
    fun a_sale_takes_10_from_the_warehouse_and_from_the_total_in_the_same_save() {
        val b = bench()
        val main = warehouse(b, "المخزن الرئيسي")
        val van = warehouse(b, "عربية المندوب", WarehouseStore.VEHICLE)
        val p = item(b, "شاي", 100.0)
        val party = customer(b)
        val store = WarehouseStore(b.sql, b.store)
        assertNull(transfer(store, main, van, p, 30.0))

        document(b, party, p, "شاي", 10.0)

        assertEquals("إجمالي الشركة", 90.0, store.companyTotal(), 0.001)
        assertEquals("المخزن الأول نزل ١٠", 60.0, store.stockOf(p, main), 0.001)
        assertEquals("المخزن التاني زي ما هو", 30.0, store.stockOf(p, van), 0.001)
        assertEquals("مجموع المخازن = رصيد الصنف", onHand(b, p), sumOfWarehouses(store, p), 0.001)
    }

    /** مرتجع ٥ ← الإجمالي ٩٥ والمخزن يرجع ٥. */
    @Test
    fun a_return_adds_5_back_to_the_warehouse_and_to_the_total() {
        val b = bench()
        val main = warehouse(b, "المخزن الرئيسي")
        val van = warehouse(b, "عربية المندوب", WarehouseStore.VEHICLE)
        val p = item(b, "شاي", 100.0)
        val party = customer(b)
        val store = WarehouseStore(b.sql, b.store)
        assertNull(transfer(store, main, van, p, 30.0))
        document(b, party, p, "شاي", 10.0)

        document(b, party, p, "شاي", 5.0, type = "sale_return", day = "2027-01-06")

        assertEquals("إجمالي الشركة", 95.0, store.companyTotal(), 0.001)
        assertEquals("المخزن الأول", 65.0, store.stockOf(p, main), 0.001)
        assertEquals("مجموع المخازن = رصيد الصنف", 95.0, sumOfWarehouses(store, p), 0.001)
    }

    /** جرد يظبط الرصيد ← الفرق يظهر كحركة تسوية على المخزن الأول. */
    @Test
    fun a_count_sets_the_balance_and_leaves_the_difference_as_a_movement() {
        val b = bench()
        val main = warehouse(b, "المخزن الرئيسي")
        val van = warehouse(b, "عربية المندوب", WarehouseStore.VEHICLE)
        val p = item(b, "شاي", 100.0)
        val store = WarehouseStore(b.sql, b.store)
        assertNull(transfer(store, main, van, p, 30.0))

        val changed = b.store.applyCount(listOf(BackupStore.CountLine(p, 80.0)), "2027-01-08T09:00:00Z")

        assertEquals("سطر واحد اتغيّر", 1, changed)
        assertEquals("إجمالي الشركة بقى اللي اتعدّ", 80.0, store.companyTotal(), 0.001)
        assertEquals("الفرق نزل على المخزن الأول", 50.0, store.stockOf(p, main), 0.001)
        assertEquals("المخزن التاني زي ما هو", 30.0, store.stockOf(p, van), 0.001)
        assertEquals("مجموع المخازن = رصيد الصنف", 80.0, sumOfWarehouses(store, p), 0.001)
        // حركة التسوية مسجّلة على المخزن الأول
        val counts = b.store.dumpQuery("SELECT warehouse_id, kind FROM stock_movements WHERE kind = 'count'")
        assertEquals(1, counts.size)
        assertEquals(main, counts[0][0] as String)
    }

    /** التحويل لصنف رصيده صفر يترفض، ومفيش حاجة بتتحرك. */
    @Test
    fun a_transfer_of_a_zero_balance_item_is_refused() {
        val b = bench()
        val main = warehouse(b, "المخزن الرئيسي")
        val van = warehouse(b, "عربية المندوب", WarehouseStore.VEHICLE)
        val p = item(b, "صنف صفر", 0.0)
        val store = WarehouseStore(b.sql, b.store)

        val refused = transfer(store, main, van, p, 1.0)

        assertNotNull("التحويل لازم يترفض", refused)
        assertTrue("الرسالة بتقول الرصيد", refused!!.contains("0"))
        assertEquals(0.0, store.stockOf(p, main), 0.001)
        assertEquals(0.0, store.stockOf(p, van), 0.001)
        assertEquals(0, store.movements(p).size)
    }

    /** الحرّاس مع بعض: بعد كل العمليات، مجموع المخازن = رصيد الصنف لكل صنف. */
    @Test
    fun the_sum_of_the_warehouses_equals_the_item_balance_for_every_item() {
        val b = bench()
        val main = warehouse(b, "الرئيسي")
        val van = warehouse(b, "العربية", WarehouseStore.VEHICLE)
        val a = item(b, "صنف أ", 100.0)
        val c = item(b, "صنف ب", 7.5)
        val d = item(b, "صنف ج", 0.0)
        val party = customer(b)
        val vendor = supplier(b)
        val store = WarehouseStore(b.sql, b.store)

        assertNull(transfer(store, main, van, a, 30.0))
        assertNull(transfer(store, van, main, a, 5.0))
        document(b, party, a, "صنف أ", 10.0)
        document(b, party, c, "صنف ب", 2.5, type = "sale_return")
        document(b, vendor, c, "صنف ب", 1.0, type = "purchase", day = "2027-01-06")
        b.store.applyCount(listOf(BackupStore.CountLine(c, 6.0)), "2027-01-08T09:00:00Z")

        for (id in listOf(a, c, d)) {
            assertEquals(
                "مجموع المخازن لازم يساوي رصيد الصنف",
                onHand(b, id),
                sumOfWarehouses(store, id),
                0.001,
            )
        }
        assertEquals("إجمالي الشركة = مجموع المخازن", store.companyTotal(), store.warehouseTotal(main) + store.warehouseTotal(van), 0.001)
    }

    /**
     * **صفوف الرصيد القديمة**: قبل التعديل كان التحويل بيكتب رصيد مطلق في `product_stock`
     * بمعرّف `صنف@مخزن`. لو فضلت، التحويل بيتحسب مرتين (٧٠/٣٠ بدل ٨٥/١٥).
     */
    @Test
    fun old_absolute_stock_rows_do_not_count_a_transfer_twice() {
        val b = bench()
        val main = warehouse(b, "الرئيسي")
        val van = warehouse(b, "العربية", WarehouseStore.VEHICLE)
        val p = item(b, "صنف قديم", 100.0)
        // الشكل القديم: رصيد مطلق بعد تحويل ١٥
        seedStockRow(b, main, p, 85.0, legacyId = true)
        seedStockRow(b, van, p, 15.0, legacyId = true)
        // وحركتين التحويل
        move(b, p, main, -15.0)
        move(b, p, van, 15.0)
        // قاعدة مستعادة: العلم مش موجود، فالتنضيف بيلف
        b.sql.exec("DELETE FROM meta WHERE key = 'stock_rows_v2'")

        val store = WarehouseStore(b.sql, b.store)

        assertEquals(85.0, store.stockOf(p, main), 0.001)
        assertEquals(15.0, store.stockOf(p, van), 0.001)
        assertEquals(100.0, store.companyTotal(), 0.001)
        assertEquals(100.0, sumOfWarehouses(store, p), 0.001)
    }

    /** صفوف الافتتاح اللي جاية مع ملف البرنامج بتتحسب، والمخزن الأول بيمتص أي فرق. */
    @Test
    fun imported_opening_rows_are_kept_and_the_first_warehouse_absorbs_the_gap() {
        val b = bench()
        val main = warehouse(b, "الرئيسي")
        val van = warehouse(b, "العربية", WarehouseStore.VEHICLE)
        val p = item(b, "سكر", 90.0)
        // ملف ويب قديم: ٥٨ + ٤٢ = ١٠٠ والحقيقة ٩٠
        seedStockRow(b, main, p, 58.0)
        seedStockRow(b, van, p, 42.0)
        b.sql.exec("DELETE FROM meta WHERE key = 'stock_rows_v2'")

        val store = WarehouseStore(b.sql, b.store)

        assertEquals("المخزن التاني زي ملفه", 42.0, store.stockOf(p, van), 0.001)
        assertEquals("الأول بيمتص الفرق", 48.0, store.stockOf(p, main), 0.001)
        assertEquals("المجموع = الحقيقة", 90.0, sumOfWarehouses(store, p), 0.001)
        assertEquals(90.0, store.companyTotal(), 0.001)
    }

    /** شاشة المخزن وبحث التحويل بيقروا نفس الرقم. */
    @Test
    fun the_stock_page_and_the_transfer_search_read_the_same_numbers() {
        val b = bench()
        val main = warehouse(b, "الرئيسي")
        val van = warehouse(b, "العربية", WarehouseStore.VEHICLE)
        val p = item(b, "شاي", 100.0)
        item(b, "سكر", 40.0)
        val store = WarehouseStore(b.sql, b.store)
        assertNull(transfer(store, main, van, p, 30.0))

        val inMain = store.stockPage(main).first { it.productId == p }
        assertEquals(70.0, inMain.qty, 0.001)
        val inVan = store.stockPage(van).first { it.productId == p }
        assertEquals(30.0, inVan.qty, 0.001)
        val forTransfer = store.productsForTransfer(main, "شاي").first { it.productId == p }
        assertEquals(70.0, forTransfer.qty, 0.001)
        assertEquals("بحث بالاسم", 2, store.stockPage(main).size)
        assertEquals("بحث بالكلمة", 1, store.stockPage(main, "سكر").size)
    }

    // ---------------------------------------------------------------- الحرّاس القدام

    @Test
    fun a_transfer_is_executed_once_and_needs_the_quantity_in_the_source() {
        val b = bench()
        val main = warehouse(b, "المخزن الرئيسي")
        val van = warehouse(b, "عربية المندوب", WarehouseStore.VEHICLE)
        val p = item(b, "صنف النقص", 5.0)
        val store = WarehouseStore(b.sql, b.store)

        val big = java.util.UUID.randomUUID().toString()
        assertNull(store.requestTransfer(WarehouseStore.TransferDraft(main, van, p, 50.0), big))
        val refused = store.executeTransfer(big)
        assertNotNull("المصدر فيه ٥ بس", refused)
        assertEquals(5.0, store.stockOf(p, main), 0.001)
        assertEquals(0.0, store.stockOf(p, van), 0.001)

        val ok = java.util.UUID.randomUUID().toString()
        assertNull(store.requestTransfer(WarehouseStore.TransferDraft(main, van, p, 5.0), ok))
        assertNull(store.executeTransfer(ok))
        assertEquals(0.0, store.stockOf(p, main), 0.001)
        assertEquals(5.0, store.stockOf(p, van), 0.001)
        // التنفيذ التاني مرفوض
        assertNotNull(store.executeTransfer(ok))
        assertEquals(5.0, store.stockOf(p, van), 0.001)
        assertEquals(5.0, store.companyTotal(), 0.001)
    }

    @Test
    fun a_cancelled_request_never_moves_stock() {
        val b = bench()
        val main = warehouse(b, "المخزن الرئيسي")
        val van = warehouse(b, "عربية المندوب", WarehouseStore.VEHICLE)
        val p = item(b, "صنف الإلغاء", 10.0)
        val store = WarehouseStore(b.sql, b.store)
        val t = java.util.UUID.randomUUID().toString()
        store.requestTransfer(WarehouseStore.TransferDraft(main, van, p, 4.0), t)
        assertNull(store.cancelTransfer(t))
        assertNotNull(store.executeTransfer(t))
        assertEquals(10.0, store.stockOf(p, main), 0.001)
        assertEquals(WarehouseStore.CANCELLED, store.transfer(t)!!.status)
        assertEquals("ملغي", store.transfer(t)!!.statusLabel)
        assertEquals(1, store.transferCount(WarehouseStore.CANCELLED))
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
        val p = item(b, "صنف مخزن واحد", 3.0)
        assertNotNull(store.requestTransfer(WarehouseStore.TransferDraft(only, only, p, 1.0)))
        // كمية صفر مرفوضة
        val other = java.util.UUID.randomUUID().toString()
        store.saveWarehouse("فرع تاني", WarehouseStore.MAIN, null, other)
        assertNotNull(store.requestTransfer(WarehouseStore.TransferDraft(only, other, p, 0.0)))
        // مخزن مش موجود مرفوض
        assertNotNull(store.requestTransfer(WarehouseStore.TransferDraft(only, "لا-يوجد", p, 1.0)))
    }

    @Test
    fun a_warehouse_with_stock_is_not_deleted() {
        val b = bench()
        val main = warehouse(b, "المخزن الرئيسي")
        val van = warehouse(b, "عربية المندوب", WarehouseStore.VEHICLE)
        item(b, "صنف الحذف", 7.0)
        val store = WarehouseStore(b.sql, b.store)
        assertNotNull(store.deleteWarehouse(main))
        assertNull(store.deleteWarehouse(van))
        assertEquals(1, store.warehouses().size)
    }

    @Test
    fun warehouses_stock_and_transfers_survive_the_backup_roundtrip() {
        val b = bench()
        val main = warehouse(b, "المخزن الرئيسي")
        val van = warehouse(b, "عربية المندوب", WarehouseStore.VEHICLE)
        val p = item(b, "صنف النسخة", 12.0)
        val store = WarehouseStore(b.sql, b.store)
        val t = java.util.UUID.randomUUID().toString()
        store.requestTransfer(WarehouseStore.TransferDraft(main, van, p, 2.0, "نسخة"), t)
        assertNull(store.executeTransfer(t, "2027-01-08T09:00:00Z"))

        val out = File.createTempFile("almandoub-warehouses-backup", ".json.gz")
        FileOutputStream(out).use { b.store.exportBackup(it) }

        val fresh = bench()
        FileInputStream(out).use { fresh.store.importBackup(it) }
        val after = WarehouseStore(fresh.sql, fresh.store)
        assertEquals(2, after.warehouses().size)
        assertEquals("المصدر بعد الاستعادة", 10.0, after.stockOf(p, main), 0.001)
        assertEquals("المستلم بعد الاستعادة", 2.0, after.stockOf(p, van), 0.001)
        assertEquals(12.0, after.companyTotal(), 0.001)
        assertEquals(1, after.transferCount(WarehouseStore.DONE))
        assertEquals("اتنفّذ", after.transfer(t)!!.statusLabel)
    }

    /** التشخيص بيعرض الصنف اللي رقمه المخزّن مش مساوي لرصيده — ومن غير ما يصلحه. */
    @Test
    fun the_mismatch_report_shows_the_stored_and_the_live_balance_without_fixing_it() {
        val b = bench()
        val main = warehouse(b, "الرئيسي")
        val p = item(b, "شاي", 100.0)
        val party = customer(b)
        val store = WarehouseStore(b.sql, b.store)
        assertEquals("صنف جديد: الرقمين متطابقين", 0, b.store.stockMismatchCount())

        // مستند اتحفظ من البرنامج: بيحسب في qty_on_hand بس، products.qty بيفضل زي ما هو
        document(b, party, p, "شاي", 10.0)

        assertEquals(1, b.store.stockMismatchCount())
        val gap = b.store.stockMismatches().single()
        assertEquals("شاي", gap.name)
        assertEquals("المخزّن القديم", 100.0, gap.stored, 0.001)
        assertEquals("الرقم الحقيقي", 90.0, gap.onHand, 0.001)
        assertEquals("الفرق", -10.0, gap.diff, 0.001)
        assertEquals("صافي المستندات", -10.0, gap.delta, 0.001)
        assertTrue("الفرق متفسّر بالمستندات", gap.explained)
        assertEquals("بيع آجل", gap.lastMoveLabel)
        assertTrue("فيه تاريخ لآخر حركة", !gap.lastMoveAt.isNullOrBlank())
        // مفيش تصليح تلقائي: العمود المخزّن زي ما هو، والمخزن بيقرا الحقيقي
        val stored = (b.store.dumpQuery("SELECT qty FROM products WHERE id = ?", listOf(p)).first()[0] as Number).toDouble()
        assertEquals(100.0, stored, 0.001)
        assertEquals(90.0, store.stockOf(p, main), 0.001)

        // **مصدر كتابة تالت** (حد كتب على `qty` من برّه): الفرق بيبقى مش متفسّر
        b.sql.exec("UPDATE products SET qty = COALESCE(qty,0) + 5 WHERE id = ?", listOf(p))
        val third = b.store.stockMismatches().single()
        assertEquals(-15.0, third.diff, 0.001)
        assertTrue("الفرق مش متفسّر", !third.explained)

        // الجرد هو اللي بيقفل الفرق
        b.store.applyCount(listOf(BackupStore.CountLine(p, 90.0)), "2027-01-08T09:00:00Z")
        assertEquals(0, b.store.stockMismatchCount())
    }

    /** شاشة الصنف بتسمّي حركة التحويل باسمها، مش «جرد». */
    @Test
    fun the_item_card_names_a_transfer_movement_as_a_transfer() {
        val b = bench()
        val main = warehouse(b, "الرئيسي")
        val van = warehouse(b, "العربية", WarehouseStore.VEHICLE)
        val p = item(b, "شاي", 50.0)
        val store = WarehouseStore(b.sql, b.store)
        assertNull(transfer(store, main, van, p, 10.0))

        val detail = b.store.itemDetail(p)!!
        assertEquals(2, detail.countRows.size)
        assertTrue(detail.countRows.any { it.label == "تحويل داخل" })
        assertTrue(detail.countRows.any { it.label == "تحويل خارج" })
        // والمستندات بتظهر من بنود الفواتير نفسها
        assertTrue(detail.movements.isEmpty())
    }

    // ---------------------------------------------------------------- أدوات

    /**
     * صف `product_stock` بالشكل اللي بييجي في ملف البرنامج (رصيد افتتاحي).
     * `legacyId = true` بيكتب المعرّف القديم `صنف@مخزن` اللي كان التحويل بيستعمله.
     */
    private fun seedStockRow(b: Bench, warehouseId: String, productId: String, qty: Double, legacyId: Boolean = false) {
        val o = org.json.JSONObject()
        o.put("id", if (legacyId) productId + "@" + warehouseId else java.util.UUID.randomUUID().toString())
        o.put("product_id", productId)
        o.put("warehouse_id", warehouseId)
        o.put("qty", qty)
        b.store.sql.exec(
            "INSERT OR REPLACE INTO chunks(tbl, seq, rows, data) VALUES('product_stock', (SELECT COALESCE(MAX(seq),-1)+1 FROM chunks WHERE tbl='product_stock'), 1, ?)",
            listOf(gzip(o.toString())),
        )
    }

    private fun move(b: Bench, productId: String, warehouseId: String, qty: Double) {
        b.store.sql.exec(
            "INSERT OR REPLACE INTO stock_movements(id, product_id, warehouse_id, qty, kind, created_at, created_ms) VALUES(?,?,?,?,?,?,?)",
            listOf(java.util.UUID.randomUUID().toString(), productId, warehouseId, qty, "transfer", "2027-01-04T08:00:00Z", 1L),
        )
    }

    private fun gzip(text: String): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        java.util.zip.GZIPOutputStream(out, 1 shl 15).use { it.write(text.toByteArray(Charsets.UTF_8)) }
        return out.toByteArray()
    }

    @Test
    fun warehouses_are_listed_newest_first() {
        val b = bench()
        val store = WarehouseStore(b.sql, b.store)
        store.saveWarehouse("مخزن قديم", WarehouseStore.MAIN, null, "w-old")
        Thread.sleep(15)
        store.saveWarehouse("مخزن وسط", WarehouseStore.MAIN, null, "w-mid")
        Thread.sleep(15)
        store.saveWarehouse("مخزن جديد", WarehouseStore.MAIN, null, "w-new")
        val names = store.warehouses().map { it.name }
        assertEquals(listOf("مخزن جديد", "مخزن وسط", "مخزن قديم"), names)
    }
}
