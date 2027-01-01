package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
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
