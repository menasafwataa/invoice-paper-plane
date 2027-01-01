package com.almandoub.nativeapp.backup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * **الاختبار الكبير: نسخة كاملة من بيانات بحجم بيانات مينا، وترجع على تليفون جديد بنفس كل رقم.**
 *
 * اللي بيتقاس:
 * 1. الملف شايل كل اللي على الجهاز — عدد صفوف ومجموع كل عمود فلوس لكل جدول، والبيان مكتوب جوه الملف.
 * 2. الاستعادة على قاعدة فاضية بترجّع نفس الأعداد ونفس المجاميع بالقرش.
 * 3. فواتير بالاسم: نفس الرقم ونفس الإجمالي ونفس الباقي ونفس البنود.
 * 4. الأزمنة: تصدير، تحقق، استعادة — بالمللي، عشان «في ثواني» تبقى رقم مش وعد.
 */
class BackupRoundTripTest {

    private fun realSizeTest(): Boolean = System.getenv("ALMANDOUB_TEST_SMALL") == null

    private fun shape(): RealSizeData.Shape = if (realSizeTest()) RealSizeData.Shape() else RealSizeData.Shape(
        invoices = 800, customers = 60, suppliers = 6, products = 90,
        payments = 200, movements = 40, expenses = 20, cheques = 5, priceLists = 2,
    )

    @Test
    fun backup_and_restore_keep_every_number() {
        val dir = TestDb.tempDir()
        val shape = shape()
        val source = File(dir, "real-size.json.gz")

        var t = System.currentTimeMillis()
        RealSizeData.write(source, shape)
        val genMs = System.currentTimeMillis() - t
        println("== الملف المولّد: ${source.length() / 1024 / 1024} ميجا في $genMs مللي")

        val phone = TestDb.open(File(dir, "phone.db"))
        val imported = try {
            t = System.currentTimeMillis()
            val stats = source.inputStream().use { phone.store.importBackup(it) }
            println("== استيراد المصدر: ${stats.invoices} فاتورة · ${stats.items} بند · ${stats.rows} صف في ${System.currentTimeMillis() - t} مللي")
            stats
        } finally {
            // القاعدة بتفضل مفتوحة للتصدير
        }

        val device = BackupNumbers.fromSql(phone.sql)
        println("== أرقام الجهاز: " + BackupReport.summary(device))
        for (line in BackupReport.tableLines(device)) println("   · $line")

        // ---------- ١. النسخة ----------
        val writer = BackupWriter(phone.store, dir, appVersion = "test", device = "jvm", sql = phone.sql)
        val backup = File(dir, "backup.json.gz")
        t = System.currentTimeMillis()
        val written = writer.writeToFile(backup)
        val writeMs = System.currentTimeMillis() - t
        println(
            "== النسخة: ${backup.length() / 1024 / 1024} ميجا في $writeMs مللي " +
                "(تصدير ${written.exportMs} · كتابة ${written.writeMs} · تحقق ${written.verifyMs})",
        )
        assertTrue("مشاكل في النسخة: " + written.problems.joinToString(" · "), written.ok)

        // البيان = الجهاز: كل عدد وكل مجموع فلوس (في الجداول اللي الجهاز بيخزّنها)
        val vsDevice = BackupNumbers.diffProjected(device, written.numbers)
        assertTrue("النسخة مش مطابقة للجهاز: " + vsDevice.joinToString(" · "), vsDevice.isEmpty())
        // **اللي كان + اللي البرنامج بيزرعه بنفسه** (الوظائف الثمانية وأي جدول بيتزرع في الشكل):
        // رقم ثابت كان بيكسر مع كل جدول جديد، والمقارنة نفسها لازم تفضل شغالة.
        // **الشركات** (١ يناير ٢٠٢٧) جدول بيتزرع بشركة واحدة، فبيتضاف لعدد الصفوف زي أي جدول مزروع.
        val seeded = listOf("companies", "roles", "members", "permissions", "scheduled_messages", "activity_log")
            .sumOf { device.count(it) }.toLong()
        assertEquals(
            "عدد صفوف الملف",
            imported.rows.toLong() + device.count("settings").toLong() + seeded,
            written.numbers.totalRows.toLong(),
        )
        // الجداول اللي الـnative مش بيحوّلها لجدول مقروء لازم تكون في الملف برضه
        assertEquals("مصاريف في الملف", shape.expenses.toLong(), written.numbers.count("expenses").toLong())
        assertEquals("شيكات في الملف", shape.cheques.toLong(), written.numbers.count("cheques").toLong())

        // ---------- ٢. استعادة على تليفون جديد ----------
        val newPhone = TestDb.open(File(dir, "new-phone.db"))
        val restore = BackupRestore(newPhone.store, dir)
        val inspection = restore.inspect(backup)
        assertTrue("الملف اترفض: " + inspection.problems.joinToString(" · "), inspection.ok)
        val manifest = inspection.manifest
        assertNotNull("الملف مفيهوش بيان", manifest)

        t = System.currentTimeMillis()
        backup.inputStream().use { newPhone.store.importBackup(it) }
        val restoreMs = System.currentTimeMillis() - t

        t = System.currentTimeMillis()
        val landing = restore.verifyLanded(manifest!!, newPhone.sql)
        val verifyMs = System.currentTimeMillis() - t
        println("== الاستعادة على جهاز جديد: $restoreMs مللي · التحقق بعدها: $verifyMs مللي")
        assertTrue("الاستعادة مش مطابقة: " + landing.problems.joinToString(" · "), landing.ok)

        // ---------- ٣. كل عدد وكل مجموع، واحد واحد ----------
        val after = BackupNumbers.fromSql(newPhone.sql)
        for (table in device.rows.keys.sorted()) {
            assertEquals("عدد صفوف $table", device.count(table).toLong(), after.count(table).toLong())
        }
        for (key in device.money.keys.sorted()) {
            assertEquals("مجموع $key", device.sum(key), after.sum(key), 0.004)
        }
        // الجداول اللي مش متحوّلة لجدول: تتأكد من الملف نفسه بعد الاستعادة
        val afterFile = BackupFile.read(backup).numbers
        assertEquals("مصاريف بعد الاستعادة", shape.expenses.toLong(), afterFile.count("expenses").toLong())

        // ---------- ٤. فواتير بالاسم ----------
        var checked = 0
        for (offset in listOf(0, 1_000, 5_000, 10_000)) {
            for (row in phone.store.pageInvoices(offset, 50, null)) {
                val a = phone.store.invoiceDetail(row.id) ?: continue
                val b = newPhone.store.invoiceDetail(row.id) ?: continue
                assertEquals("رقم الفاتورة ${row.id}", a.number, b.number)
                assertEquals("إجمالي ${a.number}", a.total, b.total, 0.001)
                assertEquals("مدفوع ${a.number}", a.paidShown, b.paidShown, 0.001)
                assertEquals("باقي ${a.number}", a.remaining ?: -1.0, b.remaining ?: -1.0, 0.001)
                assertEquals("عدد بنود ${a.number}", a.lines.size.toLong(), b.lines.size.toLong())
                assertEquals(
                    "مجموع بنود ${a.number}",
                    a.lines.sumOf { it.total }, b.lines.sumOf { it.total }, 0.001,
                )
                checked++
            }
        }
        assertTrue("مفيش فواتير اتقارنت", checked > 0)
        println("== فواتير اتقارنت بالاسم: $checked")

        // ---------- ٥. الأرصدة اللي الشاشات بتعرضها ----------
        assertEquals("رصيد العملاء", phone.store.partyTotals("customer").first, newPhone.store.partyTotals("customer").first, 0.01)
        assertEquals("رصيد الموردين", phone.store.partyTotals("supplier").first, newPhone.store.partyTotals("supplier").first, 0.01)
        val salesA = phone.store.totals("2000-01-01", "2100-01-01")
        val salesB = newPhone.store.totals("2000-01-01", "2100-01-01")
        assertEquals("إجمالي المبيعات", salesA.sales, salesB.sales, 0.01)
        assertEquals("المرتجعات", salesA.returns, salesB.returns, 0.01)
        assertEquals("المشتريات", salesA.purchases, salesB.purchases, 0.01)
        assertEquals("عدد الفواتير في المجاميع", salesA.invoices.toLong(), salesB.invoices.toLong())
        assertEquals("عدد السندات", phone.store.countVouchers().toLong(), newPhone.store.countVouchers().toLong())
        assertEquals("عدد الأطراف", phone.store.countParties("customer").toLong(), newPhone.store.countParties("customer").toLong())
        assertEquals("عدد الأصناف", phone.store.countItems().toLong(), newPhone.store.countItems().toLong())

        println("== ✓ كل الأرقام مطابقة. تصدير $writeMs مللي · استعادة $restoreMs مللي · تحقق $verifyMs مللي")
        phone.close()
        newPhone.close()
        dir.deleteRecursively()
    }

    @Test
    fun restoring_over_existing_data_replaces_it_instead_of_doubling() {
        val dir = TestDb.tempDir()
        val shape = RealSizeData.Shape(
            invoices = 300, customers = 30, suppliers = 4, products = 50,
            payments = 60, movements = 20, expenses = 10, cheques = 3, priceLists = 2,
        )
        val source = File(dir, "source.json.gz")
        RealSizeData.write(source, shape)

        val phone = TestDb.open(File(dir, "phone.db"))
        source.inputStream().use { phone.store.importBackup(it) }
        val backup = File(dir, "backup.json.gz")
        val written = BackupWriter(phone.store, dir, appVersion = "test", device = "jvm", sql = phone.sql).writeToFile(backup)
        assertTrue(written.problems.joinToString(), written.ok)

        // نفس الجهاز: بيستورد ملف تاني غلط الأول، وبعدين بيسترجع النسخة الصح
        val other = File(dir, "other.json.gz")
        RealSizeData.write(
            other,
            RealSizeData.Shape(
                invoices = 40, customers = 5, suppliers = 2, products = 10,
                payments = 5, movements = 2, expenses = 1, cheques = 1, priceLists = 1,
            ),
            seed = 7L,
        )
        other.inputStream().use { phone.store.importBackup(it) }
        assertEquals("الاستيراد التاني ممسحش", 40L, phone.store.countInvoices().toLong())

        val restore = BackupRestore(phone.store, dir)
        val inspection = restore.inspect(backup, BackupNumbers.fromSql(phone.sql))
        assertTrue("الملف اترفض فوق بيانات موجودة: " + inspection.problems.joinToString(" · "), inspection.ok)
        backup.inputStream().use { phone.store.importBackup(it) }

        assertEquals("الاستعادة ضاعفت الفواتير", shape.invoices.toLong(), phone.store.countInvoices().toLong())
        assertEquals("عدد البنود", written.numbers.count("invoice_items").toLong(),
            BackupFile.read(backup).numbers.count("invoice_items").toLong())
        val landing = restore.verifyLanded(inspection.manifest!!, phone.sql)
        assertTrue(landing.problems.joinToString(), landing.ok)
        phone.close()
        dir.deleteRecursively()
    }

    @Test
    fun truncated_file_is_refused_before_anything_is_written() {
        val dir = TestDb.tempDir()
        val shape = RealSizeData.Shape(
            invoices = 120, customers = 15, suppliers = 3, products = 25,
            payments = 30, movements = 10, expenses = 5, cheques = 2, priceLists = 1,
        )
        val source = File(dir, "source.json.gz")
        RealSizeData.write(source, shape)
        val phone = TestDb.open(File(dir, "phone.db"))
        source.inputStream().use { phone.store.importBackup(it) }
        val backup = File(dir, "backup.json.gz")
        BackupWriter(phone.store, dir, appVersion = "test", device = "jvm", sql = phone.sql).writeToFile(backup)

        // نفس الملف بس مقصوص في النص (زي تحميل قطع أو واتساب قصّه)
        val bytes = backup.readBytes()
        val cut = File(dir, "cut.json.gz")
        cut.writeBytes(bytes.copyOf(bytes.size / 2))

        val before = phone.store.countInvoices()
        val restore = BackupRestore(phone.store, dir)
        val inspection = restore.inspect(cut)
        assertTrue("الملف المقصوص اتقبل!", !inspection.ok)
        println("== الملف المقصوص اترفض: " + inspection.problems.joinToString(" · "))
        assertEquals("الملف المقصوص غيّر حاجة في القاعدة", before.toLong(), phone.store.countInvoices().toLong())
        phone.close()
        dir.deleteRecursively()
    }

    @Test
    fun tampered_manifest_is_refused() {
        val dir = TestDb.tempDir()
        val shape = RealSizeData.Shape(
            invoices = 60, customers = 10, suppliers = 2, products = 20,
            payments = 20, movements = 8, expenses = 3, cheques = 1, priceLists = 1,
        )
        val source = File(dir, "source.json.gz")
        RealSizeData.write(source, shape)
        val phone = TestDb.open(File(dir, "phone.db"))
        source.inputStream().use { phone.store.importBackup(it) }
        val backup = File(dir, "backup.json.gz")
        val written = BackupWriter(phone.store, dir, appVersion = "test", device = "jvm", sql = phone.sql).writeToFile(backup)
        assertTrue(written.problems.joinToString(), written.ok)

        // حد بيفتح الملف وبيغيّر بصمة البيان — أسهل تعديل يخبّي صفوف ناقصة
        val text = java.util.zip.GZIPInputStream(backup.inputStream()).use { it.readBytes().toString(Charsets.UTF_8) }
        val tampered = text.replace(written.manifest.fingerprint, "0".repeat(64))
        assertTrue("التعديل مش لقي مكانه في البيان", tampered != text)
        val bad = File(dir, "tampered.json.gz")
        java.util.zip.GZIPOutputStream(bad.outputStream()).use { it.write(tampered.toByteArray(Charsets.UTF_8)) }

        val inspection = BackupRestore(phone.store, dir).inspect(bad)
        assertTrue("الملف المتعدّل اتقبل!", !inspection.ok)
        println("== الملف المتعدّل اترفض: " + inspection.problems.joinToString(" · "))
        phone.close()
        dir.deleteRecursively()
    }

    @Test
    fun file_that_lost_a_table_is_refused_over_a_phone_that_has_it() {
        val dir = TestDb.tempDir()
        val full = RealSizeData.Shape(
            invoices = 150, customers = 20, suppliers = 3, products = 30,
            payments = 40, movements = 25, expenses = 6, cheques = 2, priceLists = 1,
        )
        val source = File(dir, "source.json.gz")
        RealSizeData.write(source, full)
        val phone = TestDb.open(File(dir, "phone.db"))
        source.inputStream().use { phone.store.importBackup(it) }
        val device = BackupNumbers.fromSql(phone.sql)
        assertTrue("مفيش حركة مخزون في الجهاز", device.count("stock_movements") > 0)

        // «نسخة نست المخزون»: نفس الحجم تقريبًا بس من غير حركة مخزون — سليمة في ذاتها
        val lossy = File(dir, "lossy.json.gz")
        RealSizeData.write(lossy, full.copy(movements = 0))
        val inspection = BackupRestore(phone.store, dir).inspect(lossy, device)
        assertTrue("نسخة ناقصة المخزون اتقبلت فوق جهاز فيه مخزون!", !inspection.ok)
        println("== نسخة ناقصة المخزون اترفضت: " + inspection.problems.joinToString(" · "))
        phone.close()
        dir.deleteRecursively()
    }
}
