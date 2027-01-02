package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.BackupNumbers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **بوابة «تثبيت جديد» ما تعدّيش جدول شغل بصمت** (عيب ٣٨).
 *
 * على جهاز مفيهوش فواتير، المقارنة بتقتصر على جداول شغل المستخدم. قبل كده القايمة كانت
 * «المسموح» (٩ جداول)، فأي جدول تاني — شيكات · عهد · زيارات · مصاريف · مخازن · تحويلات ·
 * صور مستندات — كان بيتخطى، والاستعادة تعدّي وتقول «✓ كل الأرقام مطابقة» والبيانات تروح.
 */
class FreshInstallGateTest {

    private fun device(vararg rows: Pair<String, Int>) =
        BackupNumbers.Numbers(rows.toMap(), emptyMap())

    private fun file(vararg rows: Pair<String, Int>) =
        BackupNumbers.Numbers(rows.toMap(), emptyMap())

    @Test
    fun a_device_with_a_cheque_and_a_file_without_cheques_is_refused() {
        val device = device("cheques" to 1, "settings" to 5)
        val f = file("invoices" to 10, "invoice_items" to 30)
        val lost = BackupNumbers.lostFromBusiness(f, device)
        assertTrue("الشيك لازم يوقف الاستعادة: $lost", lost.any { it.startsWith("cheques") })
    }

    @Test
    fun every_work_table_is_covered_not_only_invoices() {
        for (t in listOf("cheques", "rep_advances", "customer_visits", "warehouses", "stock_transfers", "expenses", "doc_photos", "products", "payments", "customers")) {
            val lost = BackupNumbers.lostFromBusiness(file("invoices" to 1), device(t to 3))
            assertTrue("جدول $t لازم يتقارن", lost.any { it.startsWith("$t:") })
        }
    }

    @Test
    fun tables_the_app_generates_do_not_block_a_fresh_install() {
        val device = device("settings" to 5, "roles" to 8, "members" to 1, "permissions" to 40, "companies" to 1)
        val lost = BackupNumbers.lostFromBusiness(file("invoices" to 10, "customers" to 3), device)
        assertEquals("مفيش شغل بيتضيع — مفيش رفض: $lost", emptyList<String>(), lost)
    }
}
