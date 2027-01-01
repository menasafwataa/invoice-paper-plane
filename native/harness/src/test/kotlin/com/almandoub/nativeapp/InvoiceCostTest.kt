package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **تكلفة البند والربح** — الأربعة اللي كانوا بيخلّوا تقرير الربح غلط:
 *
 * ١. البند ما كانش بيسجّل تكلفته خالص (`unit_cost = 0`)، فالربح كان بيطلع ١٠٠٪ وهمي.
 * ٢. فاتورة الشراء كانت بتبدأ بسعر البيع بدل آخر سعر شراء من نفس المورد (وبعده أي مورد).
 * ٣. حفظ الشراء ما كانش بيحدّث تكلفة الصنف على كارت الصنف.
 * ٤. المرتجع كان بياخد سعر النهاردة بدل سعر الفاتورة الأصلية.
 *
 * الاختبارات دي بتشتغل على نفس `BackupStore` اللي في الـAPK، بقاعدة SQLite حقيقية على الـJVM
 * (`JdbcSql` في الـharness)، وبتقيس الرقم المسجّل والربح نفسه على بيانات صغيرة.
 */
class InvoiceCostTest {

    private fun store(): BackupStore {
        val f = File.createTempFile("cost", ".db")
        f.delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:${f.absolutePath}")
        val s = BackupStore(JdbcSql(conn)) { f.length() }
        s.createSchema()
        return s
    }

    private fun item(
        s: BackupStore,
        name: String,
        sale: Double,
        cost: Double,
        cartonFactor: Double = 0.0,
    ): String = s.saveItem(
        BackupStore.ItemDraft(
            name = name,
            salePrice = sale,
            costPrice = cost,
            unit2Name = if (cartonFactor > 1.0) "كرتونة" else null,
            unit2Factor = cartonFactor,
        )
    )

    private fun party(s: BackupStore, kind: String, name: String): String =
        s.saveParty(BackupStore.PartyDraft(kind = kind, name = name))

    private fun invoice(
        s: BackupStore,
        type: String,
        partyId: String?,
        partyName: String,
        lines: List<BackupStore.DraftLine>,
        at: String = "2026-12-20T10:00:00Z",
        refInvoiceId: String? = null,
    ): String = s.saveInvoice(
        BackupStore.InvoiceDraft(
            type = type,
            partyId = partyId,
            partyName = partyName,
            createdAt = at,
            lines = lines,
            refInvoiceId = refInvoiceId,
        )
    )

    private fun line(
        productId: String?,
        name: String,
        qty: Double,
        price: Double,
        factor: Double = 1.0,
        unitCost: Double? = null,
    ) = BackupStore.DraftLine(
        productId = productId,
        productName = name,
        unit = null,
        qty = qty,
        price = price,
        unitFactor = factor,
        unitCost = unitCost,
    )

    private fun profit(s: BackupStore) = s.itemProfitReport("2000-01-01", "2100-01-01", 100)

    // ---------------------------------------------------------------- ١ + ٣

    /**
     * **الشراء بيسجّل تكلفته على البند وبينقلها لكارت الصنف فورًا**، والبيع اللي بعده بيثبتها
     * على بنده — والربح بيطلع رقم حقيقي مش ١٠٠٪.
     */
    @Test
    fun a_purchase_sets_the_item_cost_and_a_sale_records_it() {
        val s = store()
        val supplier = party(s, "supplier", "مورد النور")
        val sugar = item(s, "سكر", sale = 120.0, cost = 0.0)

        // ١٠ كيس بـ ٧٠ = ٧٠٠، والصنف كان من غير تكلفة على الكارت
        val purchase = invoice(
            s, "purchase", supplier, "مورد النور",
            listOf(line(sugar, "سكر", qty = 10.0, price = 70.0)),
        )
        // ٣) تكلفة الصنف على الكارت اتحدّثت في نفس الحفظ
        assertEquals(70.0, s.costPrice(sugar), 0.005)
        // ١) البند نفسه سجّل التكلفة
        assertEquals(70.0, s.invoiceDetail(purchase)!!.lines[0].unitCost, 0.005)

        // بيع ٢ كيس بـ ١٠٠ = ٢٠٠
        val sale = invoice(
            s, "credit_sale", party(s, "customer", "عميل الجملة"), "عميل الجملة",
            listOf(line(sugar, "سكر", qty = 2.0, price = 100.0)),
            at = "2026-12-21T10:00:00Z",
        )
        assertEquals(70.0, s.invoiceDetail(sale)!!.lines[0].unitCost, 0.005)

        val rep = profit(s)
        assertEquals(0, rep.uncostedLines)
        assertEquals(1, rep.rows.size)
        assertEquals(200.0, rep.rows[0].sales, 0.005)
        assertEquals(140.0, rep.rows[0].cost, 0.005)
        assertEquals(60.0, rep.rows[0].profit, 0.005)
        assertEquals(60.0, rep.profitTotal, 0.005)
        // **مافيش ربح ١٠٠٪**: الربح أقل من البيع بالتكلفة
        assertTrue(rep.profitTotal < rep.rows[0].sales)
    }

    /**
     * **الصنف اللي تكلفته صفر على الكارت بتتكمل من آخر سعر شراء** (قاعدة مينا)، مش تتحسب صفر
     * وتسيب الربح ١٠٠٪.
     */
    @Test
    fun a_zero_cost_item_takes_the_last_purchase_price() {
        val s = store()
        val supplier = party(s, "supplier", "مورد الزيوت")
        val oil = item(s, "زيت", sale = 100.0, cost = 0.0)
        invoice(
            s, "purchase", supplier, "مورد الزيوت",
            listOf(line(oil, "زيت", qty = 5.0, price = 60.0)),
        )
        // كارت الصنف اتفرّغ من التكلفة (زي بيانات قديمة/استيراد)
        s.updateItem(oil, BackupStore.ItemDraft(name = "زيت", salePrice = 100.0, costPrice = 0.0))
        assertEquals(0.0, s.costPrice(oil), 0.005)

        val sale = invoice(
            s, "cash_sale", null, "",
            listOf(line(oil, "زيت", qty = 1.0, price = 100.0)),
            at = "2026-12-22T10:00:00Z",
        )
        assertEquals(60.0, s.invoiceDetail(sale)!!.lines[0].unitCost, 0.005)
        assertEquals(40.0, profit(s).profitTotal, 0.005)
    }

    /** صنف مالوش أي تكلفة ولا شراء سابق: البند يتسجّل صفر، ويتعدّد «من غير تكلفة» بدل ربح وهمي. */
    @Test
    fun an_uncosted_item_is_counted_as_uncosted_not_as_profit() {
        val s = store()
        val unknown = item(s, "صنف بلا تكلفة", sale = 50.0, cost = 0.0)
        invoice(
            s, "cash_sale", null, "",
            listOf(line(unknown, "صنف بلا تكلفة", qty = 2.0, price = 50.0)),
            at = "2026-12-22T10:00:00Z",
        )
        val rep = profit(s)
        assertEquals(1, rep.uncostedLines)
        assertEquals(100.0, rep.uncostedSales, 0.005)
        assertEquals(0.0, rep.profitTotal, 0.005)
        assertEquals(0, rep.rows.size)
    }

    /** الوحدة الكبيرة: تكلفة الكرتونة = تكلفة القطعة × المعامل، فالربح بنفس وحدة السعر. */
    @Test
    fun a_carton_line_costs_the_piece_cost_times_the_factor() {
        val s = store()
        val soap = item(s, "صابون", sale = 0.0, cost = 50.0, cartonFactor = 12.0)
        val sale = invoice(
            s, "credit_sale", party(s, "customer", "عميل كرتونة"), "عميل كرتونة",
            listOf(line(soap, "صابون", qty = 1.0, price = 900.0, factor = 12.0)),
            at = "2026-12-22T10:00:00Z",
        )
        assertEquals(600.0, s.invoiceDetail(sale)!!.lines[0].unitCost, 0.005)
        assertEquals(300.0, profit(s).profitTotal, 0.005)
    }

    // ---------------------------------------------------------------- ٢

    /**
     * **آخر سعر شراء**: نفس المورد الأول، ولو مفيش يبقى آخر شراء من أي مورد — والسعر جاي مع
     * اسم المورد وتاريخ مستنده.
     */
    @Test
    fun the_last_purchase_price_prefers_the_same_supplier_then_any_supplier() {
        val s = store()
        val first = party(s, "supplier", "مورد أول")
        val second = party(s, "supplier", "مورد تاني")
        val rice = item(s, "رز", sale = 90.0, cost = 0.0)
        invoice(
            s, "purchase", first, "مورد أول",
            listOf(line(rice, "رز", qty = 5.0, price = 60.0)),
            at = "2026-12-18T10:00:00Z",
        )
        invoice(
            s, "purchase", second, "مورد تاني",
            listOf(line(rice, "رز", qty = 5.0, price = 80.0)),
            at = "2026-12-19T10:00:00Z",
        )

        val same = s.lastPurchasePrice(rice, first)!!
        assertEquals(60.0, same.price, 0.005)
        assertEquals("مورد أول", same.supplier)
        assertNotNull(same.date)
        assertEquals("2026-12-18T10:00:00Z", same.date)

        val any = s.lastPurchasePrice(rice)!!
        assertEquals(80.0, any.price, 0.005)
        assertEquals("مورد تاني", any.supplier)

        // طرف ليه شراء للصنف ده ما ينفعش يبان مصدر سعر
        val customer = party(s, "customer", "عميل")
        assertNull(s.lastPurchasePrice(rice, customer))
    }

    /** الشراء من غير سجل سابق: السعر يبدأ من كارت الصنف بدل سعر البيع. */
    @Test
    fun a_purchase_starts_from_the_card_cost_when_there_is_no_purchase_history() {
        val s = store()
        val tea = item(s, "شاي", sale = 150.0, cost = 95.0)
        assertNull(s.lastPurchasePrice(tea))
        assertEquals(95.0, s.costPrice(tea), 0.005)
        // نفس اللي الشاشة بتستخدمه: مفيش شراء سابق ⇒ كارت الصنف
        val start = s.purchaseStartPrice(tea, null)
        assertEquals(95.0, start.price, 0.005)
        assertEquals("card", start.source)
    }

    /**
     * **سطر الشراء بيبدأ بآخر سعر شراء من نفس المورد**، ولو مفيش يبقى آخر شراء من أي مورد
     * (ومعاه اسم المورد والتاريخ) — مش سعر البيع.
     */
    @Test
    fun a_purchase_line_starts_at_the_last_price_of_that_supplier() {
        val s = store()
        val first = party(s, "supplier", "مورد أول")
        val second = party(s, "supplier", "مورد تاني")
        val newcomer = party(s, "supplier", "مورد جديد")
        val rice = item(s, "رز", sale = 200.0, cost = 0.0)
        invoice(
            s, "purchase", first, "مورد أول",
            listOf(line(rice, "رز", qty = 5.0, price = 60.0)),
            at = "2026-12-18T10:00:00Z",
        )
        invoice(
            s, "purchase", second, "مورد تاني",
            listOf(line(rice, "رز", qty = 5.0, price = 80.0)),
            at = "2026-12-19T10:00:00Z",
        )

        // نفس المورد: ٦٠ مش ٨٠ ومش سعر البيع ٢٠٠
        val same = s.purchaseStartPrice(rice, first)
        assertEquals(60.0, same.price, 0.005)
        assertEquals("same_supplier", same.source)
        assertEquals("مورد أول", same.supplier)
        assertEquals("2026-12-18T10:00:00Z", same.date)

        // مورد ما اشتراش الصنف ده قبل كده: آخر شراء من أي مورد + اسمه وتاريخه
        val fresh = s.purchaseStartPrice(rice, newcomer)
        assertEquals(80.0, fresh.price, 0.005)
        assertEquals("any_supplier", fresh.source)
        assertEquals("مورد تاني", fresh.supplier)
        assertEquals("2026-12-19T10:00:00Z", fresh.date)
    }

    // ---------------------------------------------------------------- ٤

    /**
     * **المرتجع بياخد أسعار الفاتورة الأصلية وتكلفتها وقت البيع**، حتى لو سعر الصنف وتكلفته
     * اتغيّروا بعد كده — والربح بيتشال بالمرتجع زي ما دخل بالبيع.
     */
    @Test
    fun a_return_takes_the_original_invoice_prices_not_todays() {
        val s = store()
        val customer = party(s, "customer", "عميل مرتجع")
        val goods = item(s, "بضاعة", sale = 100.0, cost = 70.0)
        val sale = invoice(
            s, "credit_sale", customer, "عميل مرتجع",
            listOf(line(goods, "بضاعة", qty = 3.0, price = 100.0)),
            at = "2026-12-20T10:00:00Z",
        )
        assertEquals(90.0, profit(s).profitTotal, 0.005)

        // النهاردة: السعر ١٥٠ والتكلفة ٩٠
        s.updateItem(goods, BackupStore.ItemDraft(name = "بضاعة", salePrice = 150.0, costPrice = 90.0))

        val src = s.returnSource(sale)!!
        assertEquals("2026-12-20T10:00:00Z", s.invoiceDetail(sale)!!.createdAt)
        assertEquals(1, src.lines.size)
        assertEquals(100.0, src.lines[0].price, 0.005)
        assertEquals(70.0, src.lines[0].unitCost ?: 0.0, 0.005)
        assertEquals(customer, src.partyId)
        assertEquals("عميل مرتجع", src.partyName)

        val ret = invoice(
            s, "sale_return", src.partyId, src.partyName, src.lines,
            at = "2026-12-23T10:00:00Z", refInvoiceId = sale,
        )
        val retLine = s.invoiceDetail(ret)!!.lines[0]
        assertEquals(100.0, retLine.price, 0.005)
        assertEquals(70.0, retLine.unitCost, 0.005)

        // البيع ٣٠٠ − ٢١٠ = ٩٠ ربح، والمرتجع بيرجّعهم: صفر
        val rep = profit(s)
        assertEquals(0.0, rep.profitTotal, 0.005)
        assertEquals(0.0, rep.rows[0].profit, 0.005)
        assertEquals(0.0, rep.rows[0].cost, 0.005)
    }

    /** مرتجع فاتورة مش موجودة بيرجع `null` — مش قايمة فاضية تتقال عليها «تم». */
    @Test
    fun a_return_of_a_missing_invoice_has_no_source() {
        val s = store()
        assertNull(s.returnSource("لا-يوجد"))
    }

    // ---------------------------------------------------------------- التكلفة بتتثبت

    /**
     * **تعديل فاتورة بيع بيسيب تكلفة البند زي ما اتحفظت**، حتى لو تكلفة الصنف اتغيّرت بعد البيع.
     */
    @Test
    fun editing_a_sale_keeps_the_cost_fixed_at_sale_time() {
        val s = store()
        val goods = item(s, "بضاعة", sale = 100.0, cost = 70.0)
        val id = invoice(
            s, "credit_sale", party(s, "customer", "عميل"), "عميل",
            listOf(line(goods, "بضاعة", qty = 1.0, price = 100.0)),
            at = "2026-12-20T10:00:00Z",
        )
        s.updateItem(goods, BackupStore.ItemDraft(name = "بضاعة", salePrice = 100.0, costPrice = 95.0))
        // نفس الفاتورة زي ما الشاشة بتبعت بندها من غير تكلفة (بنت الجديدة بقت بـ ٩٥)
        assertTrue(
            s.updateInvoice(
                id,
                BackupStore.InvoiceDraft(
                    type = "credit_sale",
                    partyId = s.invoiceDetail(id)!!.partyId,
                    partyName = "عميل",
                    createdAt = "2026-12-20T10:00:00Z",
                    lines = listOf(line(goods, "بضاعة", qty = 1.0, price = 100.0)),
                ),
            )
        )
        assertEquals(70.0, s.invoiceDetail(id)!!.lines[0].unitCost, 0.005)
        assertEquals(30.0, profit(s).profitTotal, 0.005)
    }
}
