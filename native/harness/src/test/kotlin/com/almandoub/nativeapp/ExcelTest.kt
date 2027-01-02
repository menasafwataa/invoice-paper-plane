package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager
import java.util.zip.ZipInputStream

/**
 * **ملف Excel**: لازم يفتح في Excel فعلاً — يعني ZIP فيه أجزاء xlsx الصح، والأرقام أرقام
 * (مش نص)، والأصناف بتطلع من نفس الجداول اللي التقارير بتقرا منها.
 */
class ExcelTest {

    private fun store(): BackupStore {
        val path = "/tmp/excel-test.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(conn)) { File(path).length() }
        s.createSchema()
        conn.createStatement().use { st ->
            st.execute("INSERT INTO products(id, name, code, qty, qty_on_hand, sale_price, cost_price, min_qty, unit) VALUES('p1','سكر','1001',10,10,34.5,25,2,'كيلو')")
            st.execute("INSERT INTO invoices(id, number, number_tail, type, party_id, party_name, party_key, total, paid, cairo_day, kept, payment_recorded, discount, extra_charges) VALUES('i1','S-1',1,'cash_sale','c1','عميل أ','c1',345,345,'2026-12-05',1,1,0,0)")
            st.execute("INSERT INTO invoice_items(id, invoice_id, product_id, product_name, qty, price, total, unit_cost, unit_factor) VALUES('l1','i1','p1','سكر',10,34.5,345,25,1)")
        }
        return s
    }

    /** تصريح مدفوع للاختبار. */
    private fun grant(feature: PaidFeature = PaidFeature.EXCEL): PaidEntitlement =
        PaidEntitlement.grant(feature, Entitlement.Paid("2027-06-30", "ABCDE-FGHIJ", 100))!!

    /**
     * **`party_balances` على التصدير** (عيب ٢٦): «كشف حساب» و«العملاء اللي عليهم فلوس» بيخرّجوا
     * أرصدة — تصريح Excel المدفوع لوحده مش إذن بعرض أرصدة العملاء.
     */
    @Test
    fun statement_and_debtors_need_the_balances_permission() {
        val s = store()
        for (kind in listOf(Excel.Kind.STATEMENT, Excel.Kind.DEBTORS)) {
            val refused = try {
                Excel.file(s, kind, "2026-12-01", "2026-12-31", "c1", grant = grant())
                null
            } catch (e: IllegalArgumentException) {
                e.message
            }
            assertTrue("$kind لازم يترفض من غير مفتاح الأرصدة", refused != null && refused.contains("مقفولة"))
            // **وبالمفتاح بيمشي** — البوابة مش بتقفل الحاجة الصح.
            val ok = Excel.file(
                s, kind, "2026-12-01", "2026-12-31", "c1",
                grant = grant(), balancesGrant = true,
            )
            assertTrue("$kind لازم يطلع ملف لما المفتاح مفتوح", ok.bytes.isNotEmpty())
        }
    }

    /** ملف الأرباح محتاج تصريحين: التصدير + الأرباح. */
    private fun file(kind: Excel.Kind, s: BackupStore): Excel.File =
        Excel.file(
            s, kind, "2026-12-01", "2026-12-31",
            grant = grant(PaidFeature.EXCEL),
            profitGrant = if (kind == Excel.Kind.PROFIT) grant(PaidFeature.PROFIT) else null,
            // **الاختبار بيدي كل التصاريح** زي ما بيدي تصريح الدفع — البوابة نفسها ليها تست لوحدها.
            balancesGrant = true,
        )

    private fun parts(bytes: ByteArray): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        ZipInputStream(bytes.inputStream()).use { zip ->
            while (true) {
                val e = zip.nextEntry ?: break
                out[e.name] = zip.readBytes().toString(Charsets.UTF_8)
                zip.closeEntry()
            }
        }
        return out
    }

    @Test
    fun the_file_is_a_real_xlsx_package() {
        val s = store()
        val file = Excel.file(s, Excel.Kind.SALES, "2026-12-01", "2026-12-31", grant = grant())
        assertTrue("اسم الملف xlsx", file.name.endsWith(".xlsx"))
        val p = parts(file.bytes)
        for (part in listOf("[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/worksheets/sheet1.xml")) {
            assertTrue("جزء ناقص: $part", p.containsKey(part))
        }
        val sheet = p["xl/worksheets/sheet1.xml"]!!
        // الرقم مكتوب رقم (مش نص) عشان يتجمع في Excel
        assertTrue("الإجمالي رقم", sheet.contains("<v>345</v>"))
        assertTrue("اسم الطرف نص", sheet.contains("عميل أ"))
        assertTrue("ورقة المبيعات", p["xl/workbook.xml"]!!.contains("المبيعات"))
    }

    @Test
    fun every_export_builds_and_carries_its_own_sheet_name() {
        val s = store()
        for (kind in Excel.Kind.values()) {
            val f = file(kind, s)
            val p = parts(f.bytes)
            assertTrue("${kind.title}: الملف فاضي", f.bytes.size > 500)
            assertTrue("${kind.title}: مفيش ورقة", p.containsKey("xl/worksheets/sheet1.xml"))
        }
    }

    @Test
    fun the_profit_export_matches_the_report_numbers() {
        val s = store()
        val sheet = Reports.profit(s, "2026-12-01", "2026-12-31", grant = grant(PaidFeature.PROFIT))
        val f = file(Excel.Kind.PROFIT, s)
        val xml = parts(f.bytes)["xl/worksheets/sheet1.xml"]!!
        // «إجمالي المبيعات» في التقرير = 345، ولازم نفس الرقم يبقى في الملف
        assertEquals(Paper.money(345.0), sheet.summary.first { it.label == "إجمالي المبيعات" }.value)
        assertTrue("345 في الإكسل", xml.contains("<v>345</v>"))
        assertTrue("سطر صافي الربح", xml.contains("صافي الربح"))
    }

    /**
     * **ملف بيتكتب على القرص لفحص Excel الحقيقي**: العربي لازم يطلع عربي (UTF-8)، والأرقام أرقام.
     * الملف بيتفحص بـopenpyxl في نفس التشغيل.
     */
    @Test
    fun writes_a_real_file_for_the_excel_check() {
        val s = store()
        val f = Excel.file(s, Excel.Kind.SALES, "2026-12-01", "2026-12-31", grant = grant())
        val out = File("/tmp/almandoub-excel-check.xlsx")
        out.writeBytes(f.bytes)
        assertTrue("الملف اتكتب", out.length() > 500)
        val text = parts(f.bytes)["xl/worksheets/sheet1.xml"]!!
        assertTrue("العربي متسجل UTF-8 زي ما هو", text.contains("عميل أ"))
        assertTrue("الورقة RTL", text.contains("rightToLeft=\"1\""))
    }

    @Test
    fun the_stock_export_lists_the_items() {
        val s = store()
        val xml = parts(Excel.file(s, Excel.Kind.STOCK, "2026-12-01", "2026-12-31", grant = grant()).bytes)["xl/worksheets/sheet1.xml"]!!
        assertTrue("الصنف", xml.contains("سكر"))
        assertTrue("الكمية", xml.contains("<v>10</v>"))
    }

    /** **المرتجع بالسالب** في تصدير المبيعات: مجموع عمود الإجمالي = إجمالي المبيعات بعد المرتجع. */
    @Test
    fun sales_returns_are_negative_and_the_total_matches_profit_sales() {
        val s = store()
        s.sql.exec("INSERT INTO invoices(id, number, number_tail, type, party_id, party_name, party_key, total, paid, cairo_day, kept, payment_recorded, discount, extra_charges) VALUES('i2','S-2',2,'sale_return','c1','عميل أ','c1',100,100,'2026-12-06',1,1,0,0)")
        val file = Excel.file(s, Excel.Kind.SALES, "2026-12-01", "2026-12-31", grant = grant())
        val xml = parts(file.bytes)["xl/worksheets/sheet1.xml"]!!
        assertTrue("المرتجع بالسالب", xml.contains("<v>-100</v>"))
        assertTrue("صف الإجمالي", xml.contains("الإجمالي"))
        // ٣٤٥ بيع − ١٠٠ مرتجع = ٢٤٥
        assertTrue("إجمالي العمود 245", xml.contains("<v>245</v>"))
    }
}
