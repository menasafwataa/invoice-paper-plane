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
import java.sql.Connection
import java.sql.DriverManager
import java.sql.PreparedStatement

/**
 * **الطلبيات وعروض الأسعار على قاعدة حقيقية**: نفس `BackupStore` بالحرف، على SQLite على القرص.
 *
 * الحرّاس اللي الاختبارات دي بتحميها (قواعد مينا):
 * ١. مستند مش فاتورة: ما بيحرّكش رصيد ولا مخزون ولا بياخد رقم من سلسلة الفواتير.
 * ٢. التحويل بيحصل مرة واحدة — الدوسة التانية بترجّع نفس الفاتورة، مش فاتورة تانية.
 * ٣. لكل نوع سلسلة أرقام لوحده، والرقم ما بيتكررش بعد الحذف.
 * ٤. النسخة الاحتياطية بتحمل المستندات دي وترجّعها زي ما هي (من غير ما نلمس كود النسخ).
 */
class DocsTest {

    private class Bench(val file: File, val conn: Connection, val sql: Sql, val store: BackupStore, var docs: DocStore) {
        fun reopenDocs(): DocStore {
            docs = DocStore(sql, store)
            return docs
        }
    }

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-docs", ".db")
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
        return Bench(file, conn, sql, store, DocStore(sql, store))
    }

    private fun customer(b: Bench, name: String = "عميل الطلبيات"): BackupStore.PartyRow {
        b.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = name))
        return b.store.partiesPage(0, 50, "customer", name).first { it.name == name }
    }

    private fun product(b: Bench, name: String = "صنف الطلبيات", qty: Double = 10.0): BackupStore.ItemRow {
        b.store.saveItem(BackupStore.ItemDraft(name = name, unit = "قطعة", salePrice = 100.0, costPrice = 60.0, qty = qty))
        return b.store.itemsPage(0, 50, name).first { it.name == name }
    }

    private fun orderDraft(
        kind: DocKind,
        partyId: String?,
        partyName: String,
        lines: List<DocStore.Line>,
        discount: Double = 0.0,
        extras: List<DocStore.Extra> = emptyList(),
        delivery: String? = null,
        notes: String? = null,
    ) = DocStore.Draft(
        kind = kind,
        partyId = partyId,
        partyName = partyName,
        lines = lines,
        discount = discount,
        extras = extras,
        deliveryDate = delivery,
        notes = notes,
    )

    // ===================== ١) المستند مش فاتورة =====================

    @Test
    fun an_order_and_a_quote_move_neither_balance_nor_stock() {
        val b = bench()
        val c = customer(b)
        val p = product(b, qty = 10.0)
        val balanceBefore = b.store.partyStatement(c.id)!!.closing
        val stockBefore = b.store.itemsPage(0, 5, p.name).first().onHand
        val invoicesBefore = b.store.countInvoices()

        val orderId = b.docs.save(
            orderDraft(
                DocKind.ORDER, c.id, c.name,
                listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 3.0, price = 100.0)),
                delivery = "2027-01-05",
            )
        )
        val quoteId = b.docs.save(
            orderDraft(
                DocKind.QUOTE, c.id, c.name,
                listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 2.0, price = 100.0)),
                discount = 20.0,
                extras = listOf(DocStore.Extra("إضافات", 15.0)),
            )
        )

        // مفيش فاتورة اتولدت، ولا رصيد اتحرك، ولا مخزون نزل
        assertEquals(invoicesBefore, b.store.countInvoices())
        assertEquals(balanceBefore, b.store.partyStatement(c.id)!!.closing, 0.001)
        assertEquals(stockBefore, b.store.itemsPage(0, 5, p.name).first().onHand, 0.001)

        // ومش ظاهرين في قايمة الفواتير
        assertEquals(0, b.store.pageInvoices(0, 50, null).size)

        val order = b.docs.get(orderId)!!
        assertEquals("طلبية بلا رقم من سلسلة الفواتير", "00001", order.number)
        assertEquals(300.0, order.total, 0.001)
        assertFalse(order.converted)
        assertEquals("2027-01-05", order.deliveryDate)

        val quote = b.docs.get(quoteId)!!
        assertEquals("QT-00001", quote.number)
        // 2×100 = 200، ناقص خصم 20، زائد إضافات 15 = 195
        assertEquals(195.0, quote.total, 0.001)
        assertEquals(195.0, quote.linesTotal - quote.discount + quote.extraCharges, 0.001)
        assertEquals("إضافات", quote.extras.single().name)
    }

    // ===================== ٢) التحويل مرة واحدة =====================

    @Test
    fun conversion_happens_once_and_the_second_tap_returns_the_same_invoice() {
        val b = bench()
        val c = customer(b)
        val p = product(b, qty = 10.0)
        val orderId = b.docs.save(
            orderDraft(
                DocKind.ORDER, c.id, c.name,
                listOf(
                    DocStore.Line(p.id, p.name, "قطعة", qty = 3.0, price = 100.0),
                    DocStore.Line(null, "صنف بلا كارت", null, qty = 1.0, price = 50.0),
                ),
                notes = "يسلم قبل الضهر",
            )
        )
        val balanceBefore = b.store.partyStatement(c.id)!!.closing
        val stockBefore = b.store.itemsPage(0, 5, p.name).first().onHand

        val first = b.docs.convert(orderId)
        assertTrue(first.message, first.ok)
        assertNotNull(first.invoiceId)
        val invoiceId = first.invoiceId!!
        assertTrue(first.invoiceNumber!!, Regex("^L-CR-\\d{5,}$").matches(first.invoiceNumber!!))
        assertEquals(1, b.store.countInvoices())

        // **البيع بقى حقيقي دلوقتي**: الرصيد زاد بالإجمالي (350) والمخزون نزل بالكمية (3)
        assertEquals(balanceBefore + 350.0, b.store.partyStatement(c.id)!!.closing, 0.001)
        assertEquals(stockBefore - 3.0, b.store.itemsPage(0, 5, p.name).first().onHand, 0.001)

        val detail = b.store.invoiceDetail(invoiceId)!!
        assertEquals(350.0, detail.total, 0.001)
        assertEquals(2, detail.lines.size)
        assertEquals("من طلبية 00001", detail.notes!!.substringAfterLast("\n"))

        // **الدوسة التانية**: نفس الفاتورة، ومفيش فاتورة جديدة، والرصيد ما اتغيّرش تاني
        val second = b.docs.convert(orderId)
        assertFalse(second.ok)
        assertEquals(invoiceId, second.invoiceId)
        assertTrue(second.message.contains(first.invoiceNumber!!))
        assertEquals(1, b.store.countInvoices())
        assertEquals(balanceBefore + 350.0, b.store.partyStatement(c.id)!!.closing, 0.001)

        // والمستند نفسه بقى «اتحوّل» وعليه رقم الفاتورة
        val after = b.docs.get(orderId)!!
        assertTrue(after.converted)
        assertEquals("done", after.status)
        assertEquals(first.invoiceNumber, after.invoiceNumber)
        assertFalse(after.conversionUnfinished)
    }

    @Test
    fun a_quote_converts_once_and_never_twice() {
        val b = bench()
        val c = customer(b, "عميل العرض")
        val p = product(b, "صنف العرض")
        val quoteId = b.docs.save(
            orderDraft(DocKind.QUOTE, c.id, c.name, listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 2.0, price = 100.0)))
        )
        val first = b.docs.convert(quoteId)
        assertTrue(first.message, first.ok)
        val second = b.docs.convert(quoteId)
        assertFalse(second.ok)
        assertEquals(first.invoiceId, second.invoiceId)
        assertEquals(1, b.store.countInvoices())
        assertEquals("done", b.docs.get(quoteId)!!.status)
    }

    @Test
    fun an_unfinished_conversion_is_completed_by_the_next_tap_with_the_same_invoice() {
        val b = bench()
        val c = customer(b, "عميل النص")
        val p = product(b, "صنف النص")
        val orderId = b.docs.save(
            orderDraft(DocKind.ORDER, c.id, c.name, listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 1.0, price = 100.0)))
        )
        val first = b.docs.convert(orderId)
        assertTrue(first.ok)
        val invoiceId = first.invoiceId!!

        // **زي ما الجهاز يتقفل في النص**: الفاتورة اتشالت من مكانها والمستند لسه شايل معرّفها.
        assertNull(b.store.deleteInvoice(invoiceId))
        assertEquals(0, b.store.countInvoices())

        // **المستند رجع قابل للتحويل** والكلام بيقول إن الفاتورة القديمة اتلغت
        val afterDelete = b.docs.get(orderId)!!
        assertTrue(afterDelete.convertible)
        assertTrue(afterDelete.invoiceCanceled)
        assertFalse(afterDelete.converted)

        val again = b.docs.convert(orderId)
        assertTrue(again.message, again.ok)
        assertTrue(again.message, again.message.contains("اتلغت"))
        assertEquals(invoiceId, again.invoiceId)
        assertEquals(1, b.store.countInvoices())
        assertNotNull(b.store.invoiceNumber(invoiceId))
        assertTrue(b.docs.get(orderId)!!.converted)
    }

    // ===================== ٣) الترقيم =====================

    @Test
    fun each_kind_has_its_own_series_and_a_deleted_number_is_never_reused() {
        val b = bench()
        val c = customer(b, "عميل الترقيم")
        val p = product(b, "صنف الترقيم")
        val lines = listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 1.0, price = 10.0))

        val o1 = b.docs.save(orderDraft(DocKind.ORDER, c.id, c.name, lines))
        val o2 = b.docs.save(orderDraft(DocKind.ORDER, c.id, c.name, lines))
        val o3 = b.docs.save(orderDraft(DocKind.ORDER, c.id, c.name, lines))
        assertEquals(listOf("00001", "00002", "00003"), listOf(o1, o2, o3).map { b.docs.get(it)!!.number })

        // سلسلة العرض منفصلة تمامًا
        val q1 = b.docs.save(orderDraft(DocKind.QUOTE, c.id, c.name, lines))
        assertEquals("QT-00001", b.docs.get(q1)!!.number)

        // حذف آخر طلبية ما بيرجّعش رقمها للتداول
        assertTrue(b.docs.delete(o3))
        val o4 = b.docs.save(orderDraft(DocKind.ORDER, c.id, c.name, lines))
        assertEquals("00004", b.docs.get(o4)!!.number)
        assertEquals(3, b.docs.count(DocKind.ORDER))
    }

    @Test
    fun an_imported_number_shape_is_continued_not_restarted() {
        val b = bench()
        val c = customer(b, "عميل شكل الرقم")
        val p = product(b, "صنف شكل الرقم")
        // صف جاي من الويب بشكله (ORD-00012) — الجديد يكمّل عليه، ما يفتحش سلسلة تانية
        b.docs.save(
            orderDraft(DocKind.ORDER, c.id, c.name, listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 1.0, price = 10.0)))
        )
        val id = b.docs.save(
            orderDraft(DocKind.ORDER, c.id, c.name, listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 1.0, price = 10.0)))
        )
        // نعدّل الرقم في الملف نفسه (زي مستند قديم اتغيّر رقمه)
        b.sql.exec("UPDATE docs SET number = 'ORD-00012', number_tail = 12 WHERE id = ?", listOf(id))
        assertEquals("ORD-00013", b.docs.nextNumber(DocKind.ORDER))
    }

    // ===================== ٤) القايمة والبحث =====================

    @Test
    fun the_list_searches_by_number_and_party_and_pages() {
        val b = bench()
        val p = product(b, "صنف القايمة")
        val lines = listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 1.0, price = 25.0))
        val a = b.docs.save(orderDraft(DocKind.ORDER, null, "سوبر ماركت النور", lines))
        b.docs.save(orderDraft(DocKind.ORDER, null, "بقالة الأمل", lines))
        b.docs.save(orderDraft(DocKind.ORDER, null, "مخبز الصفا", lines))

        assertEquals(3, b.docs.count(DocKind.ORDER))
        assertEquals(2, b.docs.page(DocKind.ORDER, 0, 2).size)
        assertEquals(1, b.docs.page(DocKind.ORDER, 0, 50, "النور").size)
        val byNumber = b.docs.page(DocKind.ORDER, 0, 50, b.docs.get(a)!!.number)
        assertEquals(1, byNumber.size)
        assertEquals(a, byNumber[0].id)
        // البحث في نوع ما بيجيبش نوع تاني
        assertEquals(0, b.docs.page(DocKind.QUOTE, 0, 50, "النور").size)
    }

    @Test
    fun statuses_group_and_a_canceled_document_cannot_be_converted() {
        val b = bench()
        val c = customer(b, "عميل الحالة")
        val p = product(b, "صنف الحالة")
        val lines = listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 1.0, price = 10.0))
        val open = b.docs.save(orderDraft(DocKind.ORDER, c.id, c.name, lines))
        val converted = b.docs.save(orderDraft(DocKind.ORDER, c.id, c.name, lines))
        val canceled = b.docs.save(orderDraft(DocKind.ORDER, c.id, c.name, lines))
        b.docs.convert(converted)
        assertTrue(b.docs.cancel(canceled))

        val counts = b.docs.statusCounts(DocKind.ORDER).associate { it.first to it.second }
        assertEquals(1, counts["open"])
        assertEquals(1, counts["done"])
        assertEquals(1, counts["canceled"])

        // المفتوحة فوق، وبعدها اللي اتحوّلت، وبعدها الملغية
        val statuses = b.docs.page(DocKind.ORDER, 0, 50).map { it.status }
        assertEquals(listOf("open", "done", "canceled"), statuses)
        assertEquals(open, b.docs.page(DocKind.ORDER, 0, 50).first().id)

        val refusal = b.docs.convert(canceled)
        assertFalse(refusal.ok)
        assertEquals(1, b.store.countInvoices())
    }

    // ===================== ٥) النسخة الاحتياطية =====================

    @Test
    fun the_backup_file_carries_orders_and_quotations() {
        val b = bench()
        val c = customer(b, "عميل النسخة")
        val p = product(b, "صنف النسخة")
        val lines = listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 2.0, price = 100.0))
        val orderId = b.docs.save(orderDraft(DocKind.ORDER, c.id, c.name, lines, delivery = "2027-01-09"))
        val quoteId = b.docs.save(orderDraft(DocKind.QUOTE, c.id, c.name, lines, discount = 10.0))
        val convertedId = b.docs.save(orderDraft(DocKind.ORDER, c.id, c.name, lines))
        val invoice = b.docs.convert(convertedId)
        assertTrue(invoice.ok)

        val out = File.createTempFile("almandoub-docs-export", ".json.gz")
        FileOutputStream(out).use { b.store.exportBackup(it) }

        // قاعدة جديدة زي تليفون تاني: نفس الملف بيدخل ويطلع نفس المستندات
        val fresh = bench()
        FileInputStream(out).use { fresh.store.importBackup(it) }
        val docs = fresh.reopenDocs()

        assertEquals(2, docs.count(DocKind.ORDER))
        assertEquals(1, docs.count(DocKind.QUOTE))

        val order = docs.get(orderId)!!
        assertEquals("00001", order.number)
        assertEquals(200.0, order.total, 0.001)
        assertEquals("2027-01-09", order.deliveryDate)
        assertEquals(1, order.lines.size)
        assertEquals(200.0, order.lines.single().total, 0.001)
        assertFalse(order.converted)

        val quote = docs.get(quoteId)!!
        assertEquals("QT-00001", quote.number)
        assertEquals(190.0, quote.total, 0.001)

        // واللي اتحوّل بيفضل متحوّل بعد النسخة والاستعادة — ما ينفعش يتحوّل تاني
        val converted = docs.get(convertedId)!!
        assertTrue(converted.converted)
        assertEquals(invoice.invoiceNumber, converted.invoiceNumber)
        val again = docs.convert(convertedId)
        assertFalse(again.ok)
        assertEquals(1, fresh.store.countInvoices())
    }

    // ===================== ٦) الورق =====================

    @Test
    fun the_paper_says_what_it_is_and_shows_no_account_balance() {
        val b = bench()
        val c = customer(b, "عميل الورق")
        val p = product(b, "صنف الورق")
        val orderId = b.docs.save(
            orderDraft(
                DocKind.ORDER, c.id, c.name,
                listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 2.0, price = 100.0)),
                delivery = "2027-01-07",
            )
        )
        val doc = b.docs.get(orderId)!!
        val text = DocumentPaper.shareText(doc, "محل مينا", "01000000000")
        assertTrue(text, text.contains("00001"))
        assertTrue(text, text.contains("عميل الورق"))
        assertTrue(text, text.contains("200.00"))
        assertTrue(text, text.contains(dateText("2027-01-07")))
        // **مفيش سطر حساب**: المستند مش فاتورة
        assertFalse(text, text.contains("الحساب السابق"))
        assertFalse(text, text.contains("الحساب الحالي"))

        val html = DocumentPaper.printHtml(doc, "محل مينا")
        assertTrue(html, html.contains("طلبية"))
        assertTrue(html, html.contains("200.00"))
        val thermal = DocumentPaper.thermalHtml(doc, "محل مينا")
        assertTrue(thermal, thermal.contains("80mm"))
        assertTrue(thermal, thermal.contains("00001"))

        // بعد التحويل الورق بيقول رقم الفاتورة
        val invoice = b.docs.convert(orderId)
        assertTrue(invoice.ok)
        val after = b.docs.get(orderId)!!
        assertTrue(DocumentPaper.footer(after).contains(invoice.invoiceNumber!!))
    }

    @Test
    fun editing_a_document_keeps_its_number_and_its_conversion() {
        val b = bench()
        val c = customer(b, "عميل التعديل")
        val p = product(b, "صنف التعديل")
        val id = b.docs.save(
            orderDraft(DocKind.ORDER, c.id, c.name, listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 1.0, price = 100.0)))
        )
        val number = b.docs.get(id)!!.number
        val invoice = b.docs.convert(id)
        assertTrue(invoice.ok)

        // تعديل الكمية بعد التحويل: الرقم زي ما هو، والربط بالفاتورة زي ما هو
        val ok = b.docs.update(
            id,
            orderDraft(DocKind.ORDER, c.id, c.name, listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 4.0, price = 100.0))),
        )
        assertTrue(ok)
        val after = b.docs.get(id)!!
        assertEquals(number, after.number)
        assertEquals(400.0, after.total, 0.001)
        assertEquals(invoice.invoiceId, after.invoiceId)
        assertEquals("done", after.status)
        assertEquals(1, b.store.countInvoices())
    }

    // ===================== ٧) الضريبة والأسعار المجمّدة =====================

    @Test
    fun the_quotation_carries_its_discount_and_tax_into_the_invoice_unchanged() {
        val b = bench()
        val c = customer(b, "عميل الضريبة")
        val p = product(b, "صنف الضريبة")
        val quoteId = b.docs.save(
            orderDraft(
                DocKind.QUOTE, c.id, c.name,
                listOf(
                    DocStore.Line(p.id, p.name, "قطعة", qty = 2.0, price = 100.0),
                    DocStore.Line(null, "صنف تاني", null, qty = 1.0, price = 50.0),
                ),
                discount = 25.0,
                extras = listOf(DocStore.Extra("ضريبة", 15.0)),
            )
        )
        val quote = b.docs.get(quoteId)!!
        // 200 + 50 = 250، ناقص خصم 25، زائد ضريبة 15 = 240
        assertEquals(240.0, quote.total, 0.001)

        val result = b.docs.convert(quoteId)
        assertTrue(result.message, result.ok)
        val invoice = b.store.invoiceDetail(result.invoiceId!!)!!

        // **الأرقام متطابقة ١٠٠٪**: البنود والكميات والأسعار والخصم والإجمالي
        assertEquals(quote.total, invoice.total, 0.001)
        assertEquals(quote.linesTotal, invoice.linesTotal, 0.001)
        assertEquals(quote.discount, invoice.discount, 0.001)
        assertEquals(quote.extraCharges, invoice.extraCharges, 0.001)
        assertEquals(quote.lines.size, invoice.lines.size)
        for (i in quote.lines.indices) {
            assertEquals(quote.lines[i].productName, invoice.lines[i].productName)
            assertEquals(quote.lines[i].qty, invoice.lines[i].qty, 0.001)
            assertEquals(quote.lines[i].price, invoice.lines[i].price, 0.001)
        }
        // **الضريبة وصلت باسمها** — مش مدفونة في «إضافات»
        assertTrue(invoice.extraChargesRaw ?: "", (invoice.extraChargesRaw ?: "").contains("ضريبة"))
        assertEquals(15.0, taxOnInvoice(invoice.extraChargesRaw ?: ""), 0.001)
    }

    @Test
    fun prices_are_frozen_at_conversion() {
        val b = bench()
        val c = customer(b, "عميل التجميد")
        val p = product(b, "صنف التجميد")
        val quoteId = b.docs.save(
            orderDraft(DocKind.QUOTE, c.id, c.name, listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 2.0, price = 100.0)))
        )
        val result = b.docs.convert(quoteId)
        assertTrue(result.ok)

        // سعر الصنف اتغيّر بعد التحويل: الفاتورة اللي اتولدت ما بتتحركش
        b.store.updateItem(
            p.id,
            BackupStore.ItemDraft(name = p.name, unit = "قطعة", salePrice = 300.0, costPrice = 60.0, qty = 10.0),
        )
        val invoice = b.store.invoiceDetail(result.invoiceId!!)!!
        assertEquals(100.0, invoice.lines[0].price, 0.001)
        assertEquals(200.0, invoice.total, 0.001)
        // والمستند نفسه بيفضل بسعره
        assertEquals(200.0, b.docs.get(quoteId)!!.total, 0.001)
    }

    @Test
    fun the_invoice_finds_the_quotation_it_came_from() {
        val b = bench()
        val c = customer(b, "عميل الربط")
        val p = product(b, "صنف الربط")
        val quoteId = b.docs.save(
            orderDraft(DocKind.QUOTE, c.id, c.name, listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 1.0, price = 100.0)))
        )
        val result = b.docs.convert(quoteId)
        val back = b.docs.byInvoice(result.invoiceId!!)
        assertNotNull(back)
        assertEquals(quoteId, back!!.id)
        assertEquals(DocKind.QUOTE, back.kind)
        // فاتورة عادية مالهاش مستند ورا
        val plain = b.store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale", partyId = c.id, partyName = c.name,
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(p.id, p.name, "قطعة", 1.0, 100.0)),
            )
        )
        assertNull(b.docs.byInvoice(plain))
    }

    // ===================== ٨) نقدي ولا آجل وقت التحويل =====================

    @Test
    fun a_cash_conversion_creates_a_fully_paid_invoice_and_leaves_the_balance_alone() {
        val b = bench()
        val c = customer(b, "عميل النقدي")
        val p = product(b, "صنف النقدي")
        val quoteId = b.docs.save(
            orderDraft(DocKind.QUOTE, c.id, c.name, listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 2.0, price = 100.0)))
        )
        val balanceBefore = b.store.partyStatement(c.id)!!.closing

        val result = b.docs.convert(quoteId, "cash_sale")
        assertTrue(result.message, result.ok)
        val invoice = b.store.invoiceDetail(result.invoiceId!!)!!
        assertEquals("cash_sale", invoice.type)
        assertEquals(200.0, invoice.total, 0.001)
        assertEquals(200.0, invoice.paidShown, 0.001)
        // **النقدي مدفوع بالكامل**: الحساب ما اتحركش، والمخزون نزل عادي (البيع حصل)
        assertEquals(balanceBefore, b.store.partyStatement(c.id)!!.closing, 0.001)
        assertEquals(8.0, b.store.itemsPage(0, 5, p.name).first().onHand, 0.001)
        assertTrue(result.invoiceNumber!!, Regex("^L-CS-\\d{5,}$").matches(result.invoiceNumber!!))
    }

    @Test
    fun the_default_conversion_is_credit_and_moves_the_balance() {
        val b = bench()
        val c = customer(b, "عميل الآجل")
        val p = product(b, "صنف الآجل")
        val orderId = b.docs.save(
            orderDraft(DocKind.ORDER, c.id, c.name, listOf(DocStore.Line(p.id, p.name, "قطعة", qty = 1.0, price = 100.0)))
        )
        val before = b.store.partyStatement(c.id)!!.closing
        val result = b.docs.convert(orderId)
        assertTrue(result.ok)
        val invoice = b.store.invoiceDetail(result.invoiceId!!)!!
        assertEquals("credit_sale", invoice.type)
        assertEquals(0.0, invoice.paidShown, 0.001)
        assertEquals(before + 100.0, b.store.partyStatement(c.id)!!.closing, 0.001)
    }
}

/** تنفيذ `Sql` فوق JDBC — نسخة التست (نفس اللي في الـharness) عشان الـcore يفضل بلا اعتماد على موديول تاني. */
private class TestSql(private val conn: Connection) : Sql {

    override fun exec(sql: String, args: List<Any?>) {
        conn.prepareStatement(sql).use { ps -> bind(ps, args); ps.execute() }
    }

    override fun query(sql: String, args: List<Any?>): List<List<Any?>> {
        conn.prepareStatement(sql).use { ps ->
            bind(ps, args)
            ps.executeQuery().use { rs ->
                val cols = rs.metaData.columnCount
                val out = ArrayList<List<Any?>>()
                while (rs.next()) {
                    val row = ArrayList<Any?>(cols)
                    for (i in 1..cols) row.add(rs.getObject(i))
                    out.add(row)
                }
                return out
            }
        }
    }

    override fun <T> transaction(block: () -> T): T {
        val auto = conn.autoCommit
        conn.autoCommit = false
        try {
            val r = block()
            conn.commit()
            return r
        } catch (e: Throwable) {
            conn.rollback()
            throw e
        } finally {
            conn.autoCommit = auto
        }
    }

    private fun bind(ps: PreparedStatement, args: List<Any?>) {
        args.forEachIndexed { i, v ->
            when (v) {
                null -> ps.setObject(i + 1, null)
                is Int -> ps.setInt(i + 1, v)
                is Long -> ps.setLong(i + 1, v)
                is Double -> ps.setDouble(i + 1, v)
                is Float -> ps.setDouble(i + 1, v.toDouble())
                is Boolean -> ps.setInt(i + 1, if (v) 1 else 0)
                is ByteArray -> ps.setBytes(i + 1, v)
                else -> ps.setString(i + 1, v.toString())
            }
        }
    }
}
