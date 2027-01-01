package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **تلات لقطات من مراجعة ١ يناير ٢٠٢٧**:
 * ١) سقف المرتجع بالوحدة الأساسية — أصل ٢ كرتونة × ١٢ وترجيع ٢٤ قطعة مسموح.
 * ٢) منتقي الأصل: النوع جزء من الاستعلام، مش فلتر بعد `LIMIT`.
 * ٣) عدّاد الأرقام ما بيتحركش بالعرض — بيتكتب لحظة الحفظ بس.
 */
class ReviewFixesTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-review", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return store
    }

    private fun party(s: BackupStore, name: String): String =
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = name))

    private fun item(s: BackupStore, name: String): String =
        s.saveItem(BackupStore.ItemDraft(name = name, salePrice = 10.0))

    private fun sale(s: BackupStore, c: String, p: String, qty: Double = 1.0, price: Double = 10.0): String =
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = c, partyName = "عميل",
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(p, "صنف", "قطعة", qty, price)),
            ),
        )

    // ---------- ١) سقف المرتجع ----------

    @Test
    fun returningAWholeCartonInPiecesIsAllowed() {
        // أصل ٢ كرتونة، الوحدة الكبيرة معاملها ١٢ → ٢٤ وحدة أساسية
        assertNull(
            "٢٤ قطعة = ٢ كرتونة كاملة، مسموح",
            ReturnShares.overCapLeft(origQty = 2.0, origUnitFactor = 12.0, alreadyReturnedBase = 0.0, askedQty = 24.0, rowUnitFactor = 1.0),
        )
        // ونفس الكمية لو المستخدم رجّعها بكرتونة (٢ كرتونة) برضه مسموح
        assertNull(
            "٢ كرتونة مسموح",
            ReturnShares.overCapLeft(2.0, 12.0, 0.0, 2.0, 12.0),
        )
    }

    @Test
    fun goingOverTheCapReportsLeftInTheRowUnit() {
        val left = ReturnShares.overCapLeft(2.0, 12.0, 0.0, 25.0, 1.0)
        assertEquals("المتاح ٢٤ قطعة بوحدة السطر", 24.0, left!!, 0.001)
        // مرتجع سابق ١٢ وحدة أساسية → الباقي ١٢
        assertEquals(12.0, ReturnShares.overCapLeft(2.0, 12.0, 12.0, 13.0, 1.0)!!, 0.001)
        // والباقي بكرتونة: ١٢ وحدة = كرتونة واحدة
        assertEquals(1.0, ReturnShares.overCapLeft(2.0, 12.0, 12.0, 2.0, 12.0)!!, 0.001)
    }

    // ---------- ٢) منتقي الأصل ----------

    @Test
    fun salePickerIgnoresReturnsAndPurchasesEvenWhenTheyAreNewest() {
        val s = bench()
        val c = party(s, "عميل")
        val p = item(s, "صنف")
        val old = sale(s, c, p)
        // ٢٠ مستند أحدث منهم مرتجعات ومشتريات
        repeat(20) { i ->
            s.saveInvoice(
                BackupStore.InvoiceDraft(
                    type = if (i % 2 == 0) "purchase" else "sale_return",
                    partyId = c, partyName = "عميل",
                    createdAt = "2027-01-02T10:00:00Z",
                    lines = listOf(BackupStore.DraftLine(p, "صنف", "قطعة", 1.0, 5.0)),
                ),
            )
        }
        val picked = s.pageSaleInvoices(0, 15, null)
        assertEquals("فاتورة البيع القديمة لسه بتظهر", 1, picked.size)
        assertEquals(old, picked.first().id)
        assertTrue("ونوعها بيع", picked.first().type == "credit_sale")
    }

    // ---------- ٣) العدّاد ----------

    @Test
    fun showingTheNumberDoesNotMoveTheCounter() {
        val s = bench()
        val c = party(s, "عميل")
        val p = item(s, "صنف")
        val first = s.nextInvoiceNumber("cash_sale")
        val second = s.nextInvoiceNumber("cash_sale")
        val third = s.nextInvoiceNumber("cash_sale")
        assertEquals("العرض مكرر بنفس الرقم", first, second)
        assertEquals("ومش بيتحرك بالعرض", first, third)

        val saved = sale(s, c, p)
        assertEquals("أول مستند بياخد الرقم اللي اتعرض", first, s.invoiceNumber(saved))
        assertEquals("واللي بعده بيزيد واحد", "00002", s.nextInvoiceNumber("cash_sale"))
    }

    @Test
    fun deletingTheLastInvoiceDoesNotRewindTheCounter() {
        val s = bench()
        val c = party(s, "عميل")
        val p = item(s, "صنف")
        val a = sale(s, c, p)
        val b = sale(s, c, p)
        assertEquals("00002", s.invoiceNumber(b))
        s.deleteInvoice(b)
        assertEquals("الرقم اللي بعده ٣ مش ٢", "00003", s.nextInvoiceNumber("cash_sale"))
        assertEquals("والمحفوظ الأول زي ما هو", "00001", s.invoiceNumber(a))
    }
}

/**
 * **صلاحيات وظيفة مخصّصة**: كانت بتترفض لأن التحقق كان على الـenum مش على جدول `roles`.
 */
class CustomRolePermissionTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-roleperm", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return store
    }

    @Test
    fun ownerCanSavePermissionsForACustomRole() {
        val s = bench()
        val (err, key) = s.addRole(Role.OWNER, "مشرف مخزن", mapOf("reports" to true))
        assertNull("الوظيفة اتضافت: $err", err)
        val roleKey = key!!

        // حفظ صلاحية على الوظيفة المخصّصة — ده اللي كان بيترفض
        assertNull("الصلاحية اتحفظت", s.setPermission(Role.OWNER, "role", roleKey, "profits", true))
        // **الصف في القاعدة** (مصدر الحقيقة). مش بنقرا من `permissionRows` هنا لأن `TestSql`
        // بيرجّع الأعمدة نص فالمقارنة بتفشل في التست بس — قراءة أندرويد بترجّعها رقم.
        val saved = s.dumpQuery("SELECT allowed FROM permissions WHERE scope = 'role' AND ref = ? AND key = 'profits'", listOf(roleKey))
        assertEquals("الصف اتحفظ", 1, saved.size)
        assertEquals("ومفتوح", "1", saved.first().first().toString())

        // ومسحها يرجّعها لافتراضي الدور
        assertNull(s.setPermission(Role.OWNER, "role", roleKey, "profits", null))
        assertEquals("اتمسح", 0,
            s.dumpQuery("SELECT allowed FROM permissions WHERE scope = 'role' AND ref = ? AND key = 'profits'", listOf(roleKey)).size)

        // والدور اللي مش موجود فعلاً لسه بيترفض
        assertEquals("الدور مش معروف.", s.setPermission(Role.OWNER, "role", "مش-موجود", "profits", true))
    }
}
