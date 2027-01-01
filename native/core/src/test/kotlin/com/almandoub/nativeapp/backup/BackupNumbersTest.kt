package com.almandoub.nativeapp.backup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.zip.GZIPOutputStream

/**
 * **أرقام الملف**: العد والمجاميع على ملف صغير مكتوب بالإيد، عشان أي غلط في أسماء الأعمدة يبان
 * في اختبار بسيط قبل الاختبار الكبير. (الغلط الشهير: مجموع عمود `delta` والصفوف مكتوبة بـ`qty`،
 * فالمجموع صفر على الطرفين وملف ضيّع كل حركة بيعدّي «مطابق».)
 */
class BackupNumbersTest {

    private fun file(dir: File, body: String): File {
        val f = File(dir, "small.json.gz")
        GZIPOutputStream(f.outputStream()).use { it.write(body.toByteArray(Charsets.UTF_8)) }
        return f
    }

    private fun dir(): File = TestDb.tempDir()

    @Test
    fun counts_rows_and_money_per_column() {
        val d = dir()
        val f = file(
            d,
            """
            {
              "invoices":[
                {"id":"i1","number":"L-CR-00001","total":100.5,"paid_amount":40,"subtotal":110.5,"discount":10},
                {"id":"i2","number":"L-CS-00002","total":200,"paid_amount":200,"subtotal":200}
              ],
              "invoice_items":[
                {"id":"l1","invoice_id":"i1","qty":2,"price":50,"total":100,"unit_cost":30},
                {"id":"l2","invoice_id":"i1","qty":1,"price":10.5,"total":10.5,"unit_cost":5},
                {"id":"l3","invoice_id":"i2","qty":4,"price":50,"total":200,"unit_cost":35}
              ],
              "customers":[{"id":"c1","name":"عميل","opening_balance":250.25}],
              "suppliers":[],
              "stock_movements":[
                {"id":"m1","product_id":"p1","qty":5},
                {"id":"m2","product_id":"p1","qty":-2}
              ],
              "_meta":{"rows_per_table":{"invoices":2}},
              "_manifest":{"format":1,"created_at":"2026-12-28T17:28:39Z","numbers":{"rows":{},"money":{}}}
            }
            """.trimIndent(),
        )
        val n = BackupFile.read(f).numbers
        assertEquals("عدد الفواتير", 2L, n.count("invoices").toLong())
        assertEquals("عدد البنود", 3L, n.count("invoice_items").toLong())
        assertEquals("مجموع إجمالي الفواتير", 300.5, n.sum("invoices.total"), 0.001)
        assertEquals("مجموع المدفوع", 240.0, n.sum("invoices.paid_amount"), 0.001)
        assertEquals("مجموع الخصم", 10.0, n.sum("invoices.discount"), 0.001)
        assertEquals("مجموع البنود", 310.5, n.sum("invoice_items.total"), 0.001)
        assertEquals("مجموع الكميات", 7.0, n.sum("invoice_items.qty"), 0.001)
        assertEquals("مجموع التكلفة", 70.0, n.sum("invoice_items.unit_cost"), 0.001)
        assertEquals("الرصيد الافتتاحي", 250.25, n.sum("customers.opening_balance"), 0.001)
        // الحركة بتتكتب بـqty — المجموع ٣ مش صفر
        assertEquals("مجموع حركة المخزون", 3.0, n.sum("stock_movements.qty"), 0.001)
        // ٢ فاتورة + ٣ بنود + عميل + ٢ حركة مخزون؛ _meta و_manifest مش جداول
        assertEquals("_meta و_manifest مش جداول", 8L, n.totalRows.toLong())
        d.deleteRecursively()
    }

    @Test
    fun diff_names_the_table_and_both_numbers() {
        val a = BackupNumbers.Numbers(mapOf("invoices" to 100), mapOf("invoices.total" to 5000.0))
        val b = BackupNumbers.Numbers(mapOf("invoices" to 98), mapOf("invoices.total" to 4900.0))
        val diff = BackupNumbers.diff(a, b)
        assertTrue(diff.toString(), diff.contains("invoices: 100 إلى 98"))
        assertTrue(diff.toString(), diff.any { it.startsWith("invoices.total: 5000.00 إلى 4900.00") })
        assertTrue("المطابق مش المفروض يطلع فرق", BackupNumbers.diff(a, a).isEmpty())
    }

    @Test
    fun a_table_the_phone_has_but_the_file_lost_is_a_problem() {
        val device = BackupNumbers.Numbers(
            mapOf("invoices" to 10, "stock_movements" to 304),
            mapOf("stock_movements.qty" to 120.0),
        )
        val lossy = BackupNumbers.Numbers(mapOf("invoices" to 10), emptyMap())
        val missing = BackupNumbers.missingFrom(lossy, device)
        assertEquals(2L, missing.size.toLong())
        assertTrue(missing.toString(), missing.any { it.startsWith("stock_movements: الجهاز 304") })
        assertTrue("الملف الكامل مش المفروض يطلع ناقص", BackupNumbers.missingFrom(device, device).isEmpty())
    }

    @Test
    fun settings_value_changes_are_detected_even_when_the_row_count_matches() {
        val expected = BackupNumbers.Numbers(mapOf("settings" to 2), emptyMap(), mapOf("settings" to "before"))
        val changed = BackupNumbers.Numbers(mapOf("settings" to 2), emptyMap(), mapOf("settings" to "after"))
        assertTrue(BackupNumbers.diff(expected, changed).toString(), BackupNumbers.diff(expected, changed).any { it.startsWith("settings.sha256:") })
        assertTrue(BackupNumbers.lostFrom(changed, expected).toString(), BackupNumbers.lostFrom(changed, expected).any { it.startsWith("settings:") })
    }

    @Test
    fun fingerprint_changes_with_the_numbers() {
        val a = BackupNumbers.Numbers(mapOf("invoices" to 10), mapOf("invoices.total" to 100.0))
        val b = BackupNumbers.Numbers(mapOf("invoices" to 10), mapOf("invoices.total" to 100.01))
        assertTrue("نفس البصمة لرقمين مختلفين", a.fingerprint() != b.fingerprint())
        assertEquals(a.fingerprint(), BackupNumbers.Numbers.fromJson(a.toJson()).fingerprint())
    }
}
