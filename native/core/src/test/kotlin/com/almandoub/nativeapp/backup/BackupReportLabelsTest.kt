package com.almandoub.nativeapp.backup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

/**
 * **كل جدول بيظهر في شاشة النسخة الاحتياطية لازم يكون له اسم عربي** (٢ يناير ٢٠٢٧).
 *
 * العيب اللي التست بيقفله: مينا شاف `roles: 8` و`companies: 1` بالإنجليزي على شاشة النسخة،
 * لأن الجدولين ما كانوش في خريطة الأسماء فالبرنامج طبّق اسم الجدول الخام.
 */
class BackupReportLabelsTest {

    /** الجداول اللي `BackupNumbers` بيعدّها وبتظهر على الشاشة. */
    private val counted = listOf(
        "companies", "roles", "members", "permissions", "scheduled_messages", "activity_log",
        "invoices", "invoice_items", "products", "customers", "suppliers", "payments",
        "expenses", "cheques", "customer_visits", "rep_advances",
        "price_lists", "price_list_prices", "stock_movements", "stock_transfers",
        "warehouses", "doc_photos",
    )

    @Test
    fun every_counted_table_has_an_arabic_label() {
        val missing = counted.filter { BackupReport.tableLabel(it) == it }
        assertEquals("جداول من غير اسم عربي: $missing", emptyList<String>(), missing)
    }

    @Test
    fun labels_are_never_the_raw_table_name() {
        for (t in counted) {
            assertNotEquals("الجدول $t بيطلع بالإنجليزي", t, BackupReport.tableLabel(t))
        }
    }

    @Test
    fun a_table_that_is_not_known_falls_back_to_its_own_name() {
        assertEquals("brand_new_table", BackupReport.tableLabel("brand_new_table"))
    }
}
