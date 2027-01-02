package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.FileInputStream

/**
 * **شرط التعادل لأداء الحفظ** (٢ يناير ٢٠٢٧) — على **ملف مينا الحقيقي**.
 *
 * أي تحسين في مسار الحفظ (سلسلة الرصيد للجديد بس · بلوك الجديد بس · `remaining` من غير سلسلة)
 * لازم يطلّع **نفس** الأرقام اللي الحساب الكامل بيطلّعها. التست بيحفظ فاتورة، بياخد لقطة،
 * وبعدين **يعيد الحساب الكامل** (`recomputeAll`) ويقارن:
 * ١) **رصيد كل طرف** بالقرش.
 * ٢) **`previous` و`balance_after` و`balance_block` لكل مستند** بالحرف.
 *
 * لو صف واحد اختلف — الباتش ما ينفعش.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class SaveEqualsFullRecomputeTest {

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

    /** رصيد كل طرف + أعمدة الرصيد لكل مستند. */
    private fun snapshot(s: BackupStore): Pair<Map<String, Double>, Map<String, String>> {
        val balances = LinkedHashMap<String, Double>()
        for (p in s.partiesPage(0, 100000, "customer", null) + s.partiesPage(0, 100000, "supplier", null)) {
            balances[p.id] = p.balance
        }
        val rows = LinkedHashMap<String, String>()
        var offset = 0
        while (true) {
            val page = s.pageInvoices(offset, 500, null)
            if (page.isEmpty()) break
            for (row in page) {
                val d = s.invoiceDetail(row.id) ?: continue
                rows[row.id] = listOf(
                    d.previousBalance,
                    d.balanceAfter,
                    (d.balanceBlockJson ?: "").hashCode(),
                ).joinToString("|")
            }
            offset += page.size
            if (page.size < 500) break
        }
        return balances to rows
    }

    @Test
    fun a_one_save_lands_exactly_where_the_full_recompute_puts_it() {
        val s = store()
        val party = s.partiesPage(0, 1, "customer", null).firstOrNull()
        val item = s.itemsPage(0, 1, null).firstOrNull()
        val draft = BackupStore.InvoiceDraft(
            type = "credit_sale",
            partyId = party?.id,
            partyName = party?.name ?: "",
            createdAt = "2026-12-29T10:00:00",
            lines = listOf(
                BackupStore.DraftLine(
                    productId = item?.id,
                    productName = item?.name ?: "صنف",
                    unit = null,
                    qty = 2.0,
                    price = 25.0,
                    unitFactor = 1.0,
                ),
            ),
            paid = 0.0,
            paymentRecorded = true,
        )
        s.saveInvoice(draft)
        val (fastBalances, fastRows) = snapshot(s)

        s.recomputeAll()
        val (fullBalances, fullRows) = snapshot(s)

        // **كل رصيد طرف** — بالقرش.
        assertEquals("عدد الأطراف", fullBalances.size, fastBalances.size)
        for ((id, full) in fullBalances) {
            val fast = fastBalances[id]
            assertEquals("رصيد الطرف $id", full, fast ?: Double.NaN, 0.005)
        }
        // **كل مستند** — الرصيد السابق واللي بعده.
        assertEquals("عدد المستندات", fullRows.size, fastRows.size)
        var diff = 0
        val firstDiff = StringBuilder()
        for ((id, full) in fullRows) {
            val fast = fastRows[id]
            if (fast != full) {
                diff++
                if (diff <= 3) firstDiff.append(" · $id: سريع=$fast كامل=$full")
            }
        }
        assertEquals("مستندات مختلفة بعد الحساب الكامل:$firstDiff", 0, diff)
    }
}
