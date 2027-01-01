package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.zip.GZIPOutputStream

/**
 * استيراد كامل على SQLite بتاعة أندرويد نفسها، وبعده تصدير.
 *
 * الاختبار ده هو اللي كان لازم يمسك عطل «Unable to convert BLOB to string»: قراءة قطعة
 * مضغوطة (BLOB) بـgetString بترمي على أندرويد، وبتعدي عادي على الـJVM.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class FullImportTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun backupGz(): ByteArray {
        val json = """
        {
          "products":[{"id":"p1","name":"صنف ١","code":"P1","sale_price":10,"cost_price":5,"qty":3}],
          "customers":[{"id":"c1","name":"عميل","phone":"0100","opening_balance":100,"notes":null}],
          "suppliers":[],
          "invoices":[
            {"id":"i1","invoice_type":"credit_sale","party_id":"c1","party_name":"عميل","total":250,"paid_amount":50,"created_at":"2026-12-01T10:00:00.000Z","number":"A-1","payment_recorded":true,"notes":null,"subtotal":250},
            {"id":"i2","invoice_type":"cash_sale","party_id":"c1","party_name":"عميل","total":100,"paid_amount":0,"created_at":"2026-12-02T10:00:00.000Z","number":"A-2","payment_recorded":false,"notes":"","subtotal":100}
          ],
          "invoice_items":[
            {"id":"l1","invoice_id":"i1","product_id":"p1","product_name":"صنف ١","unit":"علبة","qty":5,"price":50,"total":250,"unit_cost":5},
            {"id":"l2","invoice_id":"i2","product_id":"p1","product_name":"صنف ١","unit":"علبة","qty":2,"price":50,"total":100,"unit_cost":5}
          ],
          "payments":[{"id":"y1","party_type":"customer","party_id":"c1","party_name":"عميل","amount":40,"method":"نقدي","created_at":"2026-12-03T10:00:00.000Z","number":"س-1"}],
          "expenses":[],
          "_meta":{"version":4,"complete":true},
          "_pending":{"at":null,"invoices":[],"writes":[]}
        }
        """.trimIndent()
        val out = ByteArrayOutputStream()
        GZIPOutputStream(out).use { it.write(json.toByteArray(Charsets.UTF_8)) }
        return out.toByteArray()
    }

    @Test
    fun imports_and_exports_on_android_sqlite() {
        AndroidDb.reset(ctx)
        val store = AndroidDb.get(ctx)

        val stats = store.importBackup(ByteArrayInputStream(backupGz()))
        assertEquals(2, stats.invoices)
        assertEquals(2, stats.items)
        assertEquals(1, stats.payments)

        // التصدير: بيقرا القطع المضغوطة (BLOB) — ده اللي كان بيرمي على أندرويد.
        val exported = ByteArrayOutputStream()
        store.exportBackup(exported)
        assertTrue(exported.size() > 0)

        // والفاتورة الواحدة كمان بتتقري من قطعة BLOB.
        val detail = store.invoiceDetail("i1")
        assertNotNull(detail)
        assertEquals(250.0, detail!!.total, 0.001)
        assertEquals(50.0, detail.paidShown, 0.001)
        // الباقي = (الإجمالي − المدفوع) − نصيب السند غير المربوط (٤٠) = ١٦٠
        assertEquals(160.0, detail.remaining!!, 0.001)
        // رصيد العميل = افتتاحي ١٠٠ + أثر i1 (٢٥٠−٥٠) + أثر i2 (١٠٠−١٠٠) − سند ٤٠ = ٢٦٠
        assertEquals(260.0, detail.partyBalance!!, 0.001)
        assertEquals(1, detail.lines.size)
    }
}
