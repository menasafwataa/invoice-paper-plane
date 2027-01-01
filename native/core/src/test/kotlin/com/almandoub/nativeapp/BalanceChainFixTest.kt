package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **عيوب مسار الرصيد الثلاثة** (مراجع الفلوس، ١ يناير ٢٠٢٧) — كل تست بيقيس الرقم اللي العيب
 * كان بيخرّبه على وجه التحديد:
 *
 * ١. سند دفع مربوط بفاتورة: لازم يدخل «الحساب الحالي» و«السابق» بتاع اللي بعده.
 * ٢. سند صرف على عميل: يزوّد رصيده، **ما يقلّلش** «باقي» فواتيره.
 * ٣. نسخة الفاتورة المكررة: ما تاكلش من حوض السندات وتقلّل «باقي» الأصلية.
 */
class BalanceChainFixTest {

    private class Bench(val file: File, val conn: Connection, val store: BackupStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-balance", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        conn.createStatement().use {
            it.execute("PRAGMA journal_mode=WAL")
            it.execute("PRAGMA synchronous=NORMAL")
        }
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return Bench(file, conn, store)
    }

    private fun customer(b: Bench, name: String = "عميل الرصيد"): String {
        b.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = name))
        return b.store.dumpQuery("SELECT id FROM parties WHERE name = ?", listOf(name)).first()[0] as String
    }

    private fun invoice(b: Bench, party: String, total: Double, day: String, number: String? = null): String {
        val id = b.store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party, partyName = "عميل الرصيد",
                createdAt = day + "T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(productId = null, productName = "صنف", unit = "قطعة", qty = 1.0, price = total)),
                paid = 0.0, paymentRecorded = false,
            ),
        )
        if (number != null) b.conn.createStatement().use { it.execute("UPDATE invoices SET number = '$number' WHERE id = '$id'") }
        return id
    }

    private fun voucher(b: Bench, party: String, amount: Double, direction: String, invoiceId: String? = null, day: String = "2027-01-05") {
        b.store.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = party, amount = amount, method = "نقدي",
                direction = direction, createdAt = day + "T12:00:00Z", invoiceId = invoiceId,
            ),
        )
    }

    private fun row(b: Bench, sql: String): List<Any?> = b.store.dumpQuery(sql).first()

    private fun num(v: Any?): Double = (v as? Number)?.toDouble() ?: 0.0

    /** **عيب ١**: آجل ١٠٠٠ + سند ٤٠٠ مربوط → «الحساب الحالي» ٦٠٠ واللي بعده «السابق» ٦٠٠. */
    @Test
    fun linkedVoucherIsInsideBalanceAfter() {
        val b = bench()
        val p = customer(b)
        val first = invoice(b, p, 1000.0, "2027-01-02")
        voucher(b, p, 400.0, "in", invoiceId = first, day = "2027-01-03")
        val second = invoice(b, p, 500.0, "2027-01-04")
        b.store.recomputeAll()

        val r = row(b, "SELECT remaining, previous, balance_after FROM invoices WHERE id = '$first'")
        assertEquals("الباقي على الفاتورة", 600.0, num(r[0]), 0.01)
        assertEquals("الحساب الحالي بعد السند المربوط", 600.0, num(r[2]), 0.01)
        val nxt = row(b, "SELECT previous FROM invoices WHERE id = '$second'")
        assertEquals("المستند اللي بعده يبدأ من نفس الرقم — مفيش قفزة", 600.0, num(nxt[0]), 0.01)
    }

    /** **عيب ٢**: سند صرف ٥٠٠ على عميل عليه ١٠٠٠ → رصيده ١٥٠٠ و«الباقي» يفضل ١٠٠٠. */
    @Test
    fun paymentToCustomerDoesNotReduceRemaining() {
        val b = bench()
        val p = customer(b)
        val inv = invoice(b, p, 1000.0, "2027-01-02")
        voucher(b, p, 500.0, "out", day = "2027-01-03")
        b.store.recomputeAll()

        val r = row(b, "SELECT remaining FROM invoices WHERE id = '$inv'")
        assertEquals("سند الصرف ما يقلّلش الباقي", 1000.0, num(r[0]), 0.01)
        val bal = row(b, "SELECT balance FROM parties WHERE id = '$p'")
        assertEquals("رصيد العميل يزوّد ٥٠٠", 1500.0, num(bal[0]), 0.01)
    }

    /** **عيب ٣**: نسخة مكررة أقدم ما تاكلش من حوض السندات. */
    @Test
    fun duplicateInvoiceDoesNotEatTheVoucherPool() {
        val b = bench()
        val p = customer(b)
        // نسختين بنفس الرقم: الأحدث تعديلًا هي المحتفظ بيها، والأقدم kept = 0
        val older = invoice(b, p, 600.0, "2027-01-02", number = "X-1")
        val newer = invoice(b, p, 600.0, "2027-01-03", number = "X-1")
        b.store.recomputeAll()
        val kept = row(b, "SELECT id FROM invoices WHERE number = 'X-1' AND COALESCE(kept,1) = 1").first()
        assertEquals("المحتفظ بيه هو الأحدث", newer, kept)
        assertEquals("الأقدم مكرر", 0.0, num(row(b, "SELECT kept FROM invoices WHERE id = '$older'").first()), 0.01)

        voucher(b, p, 400.0, "in", day = "2027-01-04")
        b.store.recomputeAll()

        val r = row(b, "SELECT remaining FROM invoices WHERE id = '$kept'")
        assertEquals("٤٠٠ من ٦٠٠ → الباقي ٢٠٠ (المكرر ما اكلش الحوض)", 200.0, num(r[0]), 0.01)
    }
}

/**
 * **عيب ٤ (١ يناير ٢٠٢٧): رقمين لنفس الحاجة على شاشة واحدة.**
 * فاتورة ١٠٠٠ يوم ٢ · فاتورة ٥٠٠ يوم ٤ · سند ٤٠٠ **مربوط بالتانية** يوم ٥.
 * قبل الإصلاح: الأولى كانت «مدفوع ٤٠٠ / الحالي ٦٠٠» و«الباقي على الفاتورة ١٠٠٠» في نفس الشاشة.
 */
class VoucherOfAnotherInvoiceTest {

    private class Bench(val file: File, val conn: Connection, val store: BackupStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-two-invoices", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return Bench(file, conn, store)
    }

    private fun customer(b: Bench): String {
        b.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل فاتورتين"))
        return b.store.dumpQuery("SELECT id FROM parties WHERE name = 'عميل فاتورتين'").first()[0] as String
    }

    private fun invoice(b: Bench, party: String, total: Double, day: String): String =
        b.store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party, partyName = "عميل فاتورتين",
                createdAt = day + "T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(productId = null, productName = "صنف", unit = "قطعة", qty = 1.0, price = total)),
                paid = 0.0, paymentRecorded = false,
            ),
        )

    @Test
    fun aVoucherOnTheSecondInvoiceDoesNotPayTheFirst() {
        val b = bench()
        val c = customer(b)
        val first = invoice(b, c, 1000.0, "2027-01-02")
        val second = invoice(b, c, 500.0, "2027-01-04")
        b.store.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = c, amount = 400.0, method = "نقدي",
                direction = "in", createdAt = "2027-01-05T12:00:00Z", invoiceId = second,
            ),
        )

        val d1 = b.store.invoiceDetail(first)!!
        assertEquals("الأولى: السابق صفر", 0.0, d1.previousBalance, 0.001)
        assertEquals("والحالي = إجماليها (مفيش دفع عليها)", 1000.0, d1.balanceAfter, 0.001)
        assertEquals("والباقي عليها ١٠٠٠", 1000.0, d1.remaining!!, 0.001)
        // الورق: السابق + الفاتورة − المدفوع = الحالي ⇒ المدفوع = ٠
        val paid1 = d1.previousBalance + d1.total - d1.balanceAfter
        assertEquals("المدفوع على الورق صفر", 0.0, paid1, 0.001)

        val d2 = b.store.invoiceDetail(second)!!
        assertEquals("التانية: السابق ١٠٠٠", 1000.0, d2.previousBalance, 0.001)
        assertEquals("والحالي ١١٠٠ (بعد سندها)", 1100.0, d2.balanceAfter, 0.001)
        assertEquals("والباقي عليها ١٠٠", 100.0, d2.remaining!!, 0.001)
        val paid2 = d2.previousBalance + d2.total - d2.balanceAfter
        assertEquals("والمدفوع على الورق ٤٠٠", 400.0, paid2, 0.001)

        // **سند حر (مش مربوط) بعد الفاتورة**: ما يدخلش في بلوك الفاتورة، بس يقلّل رصيد العميل.
        val c2 = b.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل السند الحر"))
        val p2 = b.store.dumpQuery("SELECT id FROM parties WHERE name = 'عميل السند الحر'").first()[0] as String
        val inv = b.store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = p2, partyName = "عميل السند الحر",
                createdAt = "2027-01-02T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(null, "صنف", "قطعة", 1.0, 800.0)),
                paid = 0.0, paymentRecorded = false,
            ),
        )
        b.store.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = p2, amount = 300.0, method = "نقدي",
                direction = "in", createdAt = "2027-01-06T12:00:00Z", invoiceId = null,
            ),
        )
        val free = b.store.invoiceDetail(inv)!!
        assertEquals("السند الحر ما دخلش في بلوك الفاتورة", 800.0, free.balanceAfter, 0.001)
        assertEquals("لكن رصيد العميل نقص", 500.0, b.store.partyStatement(p2)!!.closing, 0.001)
        // **ملاحظة مفتوحة**: «الباقي على الفاتورة» بيسحب من السندات الحرة FIFO (٥٠٠ مش ٨٠٠).
        // ده سلوك قديم مستقل عن بلوك الحساب — سؤال لمينا: الباقي ده يتعرض ولا يفضل على ٨٠٠؟

        // ورقة الفاتورة الأولى: خمسة سطور بتقفل
        val lines = Paper.accountLines(d1)
        val paidLine = lines.first { it.label == "المدفوع" }
        assertTrue("سطر المدفوع صفر على ورق الأولى: ${paidLine.value}", paidLine.value.startsWith("0.00"))
    }
}

/**
 * **عيب ٥١ (١ يناير ٢٠٢٧)**: سند مربوط بفاتورة و**تاريخه قبلها** — كان بيتخصم مرتين في
 * «الحساب الحالي» (مرة جوه `before` ومرة في `after`)، فالرصيد يطلع أقل من الحقيقة.
 */
class VoucherBeforeInvoiceTest {

    private class Bench(val file: File, val conn: Connection, val store: BackupStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-voucher-before", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return Bench(file, conn, store)
    }

    @Test
    fun aVoucherDatedBeforeItsInvoiceIsNotCountedTwice() {
        val b = bench()
        b.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل السند القديم"))
        val p = b.store.dumpQuery("SELECT id FROM parties WHERE name = 'عميل السند القديم'").first()[0] as String

        // السند يوم ٣ والفاتورة يوم ٥ — السند مربوط بيها
        val inv = b.store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = p, partyName = "عميل السند القديم",
                createdAt = "2027-01-05T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(null, "صنف", "قطعة", 1.0, 1000.0)),
                paid = 0.0, paymentRecorded = false,
            ),
        )
        b.store.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = p, amount = 400.0, method = "نقدي",
                direction = "in", createdAt = "2027-01-03T12:00:00Z", invoiceId = inv,
            ),
        )

        val d = b.store.invoiceDetail(inv)!!
        // السند قبل الفاتورة: داخل في «السابق» أصلاً (−٤٠٠)، فالحالي = −٤٠٠ + ١٠٠٠ = ٦٠٠
        assertEquals("السابق −٤٠٠", -400.0, d.previousBalance, 0.001)
        assertEquals("الحالي ٦٠٠ (مش −٢٠٠ ولا −٨٠٠)", 600.0, d.balanceAfter, 0.001)
        assertEquals("والباقي على الفاتورة ٦٠٠", 600.0, d.remaining!!, 0.001)
        assertEquals("ورصيد العميل ٦٠٠", 600.0, b.store.partyStatement(p)!!.closing, 0.001)
    }
}
