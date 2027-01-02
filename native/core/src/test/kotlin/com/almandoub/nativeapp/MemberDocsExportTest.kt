package com.almandoub.nativeapp

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **نسخة العضو من شغله** (٢ يناير ٢٠٢٧): من شاشة القفل، العضو بيطلّع **مستنداته هو بس** — مش بيانات
 * الشركة. الاختبار بيحرس الحدود: مفيش عملاء ولا أصناف ولا تكلفة ولا أرصدة في الملف، ومفيش مستند
 * حد تاني، والعضو اللي مالوش مستندات بياخد رسالة مش ملف فاضي، وصاحب الحساب ما بياخدهاش من هنا.
 */
class MemberDocsExportTest {

    private class Bench(val store: BackupStore, val conn: Connection)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-memberdocs", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return Bench(store, conn)
    }

    private fun Bench.party(name: String): String {
        store.saveParty(BackupStore.PartyDraft(kind = "customer", name = name))
        return store.dumpQuery("SELECT id FROM parties WHERE name = '$name'").first()[0] as String
    }

    /** فاتورة باسم كاتبها ([writer]) — والمندوب عليها ممكن يكون حد تاني. */
    private fun Bench.invoice(writer: String?, partyName: String, total: Double = 100.0, repId: String? = null): String {
        val id = party(partyName + "-" + System.nanoTime())
        store.currentUserId = writer
        return store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = id, partyName = partyName,
                createdAt = "2027-01-02T10:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(
                        productId = null, productName = "صنف خاص", unit = "قطعة",
                        qty = 2.0, price = total / 2.0,
                    ),
                ),
                repId = repId,
            ),
        )
    }

    private fun Bench.voucher(writer: String?, amount: Double = 50.0) {
        val id = party("عميل سند-" + System.nanoTime())
        store.currentUserId = writer
        store.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = id, amount = amount, method = "نقدي",
                direction = "in", createdAt = "2027-01-02T12:00:00Z",
            ),
        )
    }

    private fun export(store: BackupStore, memberId: String?): Pair<BackupStore.MemberDocs?, String?> {
        val out = ByteArrayOutputStream()
        val r = store.exportMemberDocuments(memberId, out)
        lastBody = out.toString("UTF-8")
        return r
    }

    private var lastBody: String = ""

    @Test
    fun only_his_own_documents_go_out() {
        val b = bench()
        val me = b.store.saveMember("محمود", "01000000301", Role.REP.key)
        val other = b.store.saveMember("سامي", "01000000302", Role.REP.key)
        val mine1 = b.invoice(me, "عميل أ")
        val mine2 = b.invoice(me, "عميل ب")
        val notMine = b.invoice(other, "عميل ج")
        b.voucher(me)
        val (counts, error) = export(b.store, me)
        assertNull(error)
        assertEquals(2, counts!!.invoices)
        assertEquals(1, counts.vouchers)
        val json = JSONObject(lastBody)
        val ids = (0 until json.getJSONArray("invoices").length())
            .map { json.getJSONArray("invoices").getJSONObject(it).getString("id") }
        assertTrue("فواتيري", ids.contains(mine1) && ids.contains(mine2))
        assertFalse("فاتورة زميلي ما تطلعش", ids.contains(notMine))
        assertEquals(1, json.getJSONArray("vouchers").length())
        assertEquals("member-documents", json.getString("_kind"))
    }

    @Test
    fun an_invoice_where_he_is_the_rep_counts_as_his() {
        val b = bench()
        val me = b.store.saveMember("محمود", "01000000303", Role.REP.key)
        val writer = b.store.saveMember("سكرتيرة", "01000000304", Role.REP.key)
        val onMyRoute = b.invoice(writer, "عميل د", repId = me)
        val (counts, error) = export(b.store, me)
        assertNull(error)
        assertEquals(1, counts!!.invoices)
        assertTrue(lastBody.contains(onMyRoute))
    }

    @Test
    fun the_company_books_do_not_go_out() {
        val b = bench()
        val me = b.store.saveMember("محمود", "01000000305", Role.REP.key)
        b.invoice(me, "عميل هـ")
        b.party("عميل ما لوش مستند")
        // **صنف بتكلفة** في القاعدة: تكلفة الشراء ما تطلعش في نسخة العضو.
        b.conn.prepareStatement(
            "INSERT OR REPLACE INTO products(id, name, code, qty, sale_price, cost_price, unit)" +
                " VALUES('p1','صنف بكلفة','SKU-1',5,300,987654,'قطعة')",
        ).use { it.execute() }
        val (_, error) = export(b.store, me)
        assertNull(error)
        val json = JSONObject(lastBody)
        for (forbidden in listOf("parties", "products", "price_lists", "settings", "members", "permissions")) {
            assertFalse("مفيش جدول $forbidden", json.has(forbidden))
        }
        assertFalse("اسم عميل مالوش مستند ما يطلعش", lastBody.contains("عميل ما لوش مستند"))
        assertFalse("التكلفة ما تطلعش", lastBody.contains("987654"))
        val inv = json.getJSONArray("invoices").getJSONObject(0)
        assertFalse("مفيش رصيد بعد المستند", inv.has("balance_after"))
        assertFalse("مفيش أثر على حساب الطرف", inv.has("party_effect"))
        assertEquals("إجمالي المستند زي ما هو", 100.0, inv.getDouble("total"), 0.001)
        assertEquals("وبنوده", 2.0, inv.getJSONArray("items").getJSONObject(0).getDouble("qty"), 0.001)
    }

    @Test
    fun a_member_without_documents_gets_a_clear_message_not_an_empty_file() {
        val b = bench()
        val me = b.store.saveMember("محمود", "01000000306", Role.REP.key)
        val (counts, error) = export(b.store, me)
        assertNull(counts)
        assertNotNull(error)
        assertTrue("رسالة واضحة", error!!.contains("مفيش مستندات"))
        assertTrue("مفيش ملف", lastBody.isEmpty())
    }

    @Test
    fun the_owner_does_not_get_a_copy_from_the_closed_screen() {
        val b = bench()
        val owner = b.store.saveMember("صاحب الحساب", "01000000307", Role.OWNER.key)
        b.invoice(owner, "عميل و")
        val (counts, error) = export(b.store, owner)
        assertNull(counts)
        assertTrue(error!!.contains("صاحب الحساب"))
        assertTrue(lastBody.isEmpty())
    }

    @Test
    fun an_unlinked_device_gets_a_refusal() {
        val b = bench()
        assertNotNull(export(b.store, null).second)
        assertNotNull(export(b.store, "  ").second)
        assertTrue(lastBody.isEmpty())
    }

    @Test
    fun a_removed_member_still_gets_his_own_documents() {
        val b = bench()
        val me = b.store.saveMember("محمود", "01000000308", Role.REP.key)
        b.invoice(me, "عميل ز")
        // **اتشال من الفريق**: صفّه مش موجود، ومستنداته لسه باسم معرّفه.
        assertNull(b.store.removeMember(Role.OWNER, me, isSelf = false))
        val (counts, error) = export(b.store, me)
        assertNull(error)
        assertEquals(1, counts!!.invoices)
    }
}
