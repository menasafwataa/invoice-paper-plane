package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream
import java.time.Instant

/**
 * **الحفظ الجزئي لازم يطلع نفس رقم الحساب الكامل** — على ملف مينا الحقيقي، لكل الأطراف ولكل
 * المستندات. لو فيه فرق واحد، الحفظ الجزئي ما ينفعش يدخل البرنامج.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class BalanceParityTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use {
            s.importBackup(it)
        }
        return s
    }

    private fun balances(s: BackupStore): Map<String, Double> =
        s.partiesPage(0, 100000, "customer", null).associate { it.id to it.balance } +
            s.partiesPage(0, 100000, "supplier", null).associate { it.id to it.balance }

    private fun invoiceRows(s: BackupStore): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        var offset = 0
        while (true) {
            val page = s.pageInvoices(offset, 500, null)
            if (page.isEmpty()) break
            for (row in page) {
                val d = s.invoiceDetail(row.id) ?: continue
                out[row.id] = listOf(
                    d.total, d.paidShown, d.remaining ?: -1.0, if (d.kept) 1 else 0, d.number,
                ).joinToString("|")
            }
            offset += page.size
            if (page.size < 500) break
        }
        return out
    }

    @Test
    fun a_saved_invoice_leaves_every_balance_exactly_where_the_full_recompute_puts_it() {
        val s = store()
        val before = balances(s)
        assertEquals("٢١٥ طرف في ملفه", 215, before.size)

        val party = s.partiesPage(0, 1, "customer", null).first()
        val item = s.itemsPage(0, 1, null).first()

        // ثلاث عمليات من الطريق السريع: فاتورة جديدة، تعديلها، وسند عليها.
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party.id, partyName = party.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(item.id, item.name, item.unit, qty = 3.0, price = 41.25)),
                paid = 50.0,
            ),
        )
        s.updateInvoice(
            id,
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party.id, partyName = party.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(item.id, item.name, item.unit, qty = 4.0, price = 41.25)),
                paid = 60.0,
            ),
        )
        s.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = party.id, amount = 35.0, method = "cash",
                createdAt = Instant.now().toString(), invoiceId = id,
            ),
        )

        val partialBalances = balances(s)
        val partialInvoices = invoiceRows(s)

        // الحساب الكامل هو المرجع.
        s.recomputeAll()
        val fullBalances = balances(s)
        val fullInvoices = invoiceRows(s)

        var diffs = 0
        for ((pid, value) in fullBalances) {
            val got = partialBalances[pid]
            if (got == null || Math.abs(got - value) > 0.004) {
                diffs++
                if (diffs <= 5) println("PARTY DIFF " + pid + " partial=" + got + " full=" + value)
            }
        }
        assertEquals("أرصدة الأطراف: صفر فرق", 0, diffs)

        var invDiffs = 0
        for ((iid, value) in fullInvoices) {
            if (partialInvoices[iid] != value) {
                invDiffs++
                if (invDiffs <= 5) println("INVOICE DIFF " + iid + " partial=" + partialInvoices[iid] + " full=" + value)
            }
        }
        assertEquals("المستندات: صفر فرق", 0, invDiffs)

        // والرصيد اللي اتغيّر هو رصيد طرفه بس — الباقي زي ما هو.
        val changed = before.filter { (pid, v) -> Math.abs((fullBalances[pid] ?: 0.0) - v) > 0.004 }
        assertEquals("اللي اتحرك طرف واحد بس", setOf(party.id), changed.keys)
    }
}
