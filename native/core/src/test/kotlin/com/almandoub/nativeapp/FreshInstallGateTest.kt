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

    /**
     * **حالة مينا بالحرف** (عيب ٤٩ · ٢ يناير ٢٠٢٧): تثبيت جديد فيه صفوف بذرة — ٨ أدوار · ١ سجل ·
     * ١ شركة · **١ عميل** · **١ قايمة أسعار** · ٠ فواتير — وملف نسخة حقيقي. الاستعادة كانت
     * بتترفض لأن العميل وقايمة الأسعار جداول شغل، مع إنهم مش شغل حقيقي.
     */
    @Test
    fun a_fresh_install_with_seed_rows_accepts_a_real_backup() {
        val device = device(
            "roles" to 8, "activity_log" to 1, "companies" to 1,
            "parties" to 1, "customers" to 1, "price_lists" to 1, "settings" to 3,
        )
        val f = file("invoices" to 10, "invoice_items" to 30, "parties" to 5)
        assertEquals("لازم تعدّي — مفيش شغل حقيقي على الجهاز", emptyList<String>(), BackupNumbers.lostOnRestore(f, device))
    }

    /** والعكس: جهاز فيه فاتورة واحدة وملف مفيهوش فواتير ⇒ **يترفض**. */
    @Test
    fun a_device_with_one_invoice_still_refuses_a_file_without_invoices() {
        val device = device("invoices" to 1, "invoice_items" to 3, "settings" to 3)
        val f = file("parties" to 5)
        val lost = BackupNumbers.lostOnRestore(f, device)
        assertTrue("الفاتورة لازم توقف الاستعادة: $lost", lost.any { it.startsWith("invoices") })
    }

    /** وجهاز فيه شيك بس (مفيش فواتير) لسه محمي — عيب ٣٨ ما رجعش. */
    @Test
    fun a_cheque_without_invoices_is_still_protected() {
        val device = device("cheques" to 1, "settings" to 3)
        val lost = BackupNumbers.lostOnRestore(file("invoices" to 1), device)
        assertTrue("الشيك لسه بيمنع: $lost", lost.any { it.startsWith("cheques") })
    }
}
