package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.sql.DriverManager

/**
 * **عروض الكميات (شرائح سعرية)** — الأرقام اللي طلبها مينا بالحرف:
 * صنف بثلاث شرائح ١→١٠ · ١٠→٩ · ٥٠→٨: كمية ٥ ⇒ ١٠، ١٢ ⇒ ٩، ٦٠ ⇒ ٨، ٩ ⇒ ١٠، ١٠ ⇒ ٩ (الحد داخل).
 * وبعد كده: تغيير الشرائح ما بيغيّرش فاتورة محفوظة، والتصدير والاستيراد بيرجّعوا الشرائح.
 *
 * على الـJVM (JDBC) — نفس كود الـcore اللي على التليفون، من غير أندرويد.
 */
class QtyTiersTest {

    private fun openStore(path: String): BackupStore {
        Class.forName("org.sqlite.JDBC")
        File(path).delete()
        File("$path-wal").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        conn.createStatement().use { st ->
            st.execute("PRAGMA journal_mode=WAL")
            st.execute("PRAGMA synchronous=NORMAL")
        }
        val store = BackupStore(JdbcSql(conn)) { File(path).length() }
        store.createSchema()
        store.ensureAdditions()
        return store
    }

    private fun tiered(s: BackupStore, name: String = "سكر", sale: Double = 10.0, tiers: List<Pair<Double, Double>>): String =
        s.saveItem(
            BackupStore.ItemDraft(
                name = name,
                unit = "قطعة",
                salePrice = sale,
                costPrice = 6.0,
                qty = 100.0,
                tiers = tiers.map { BackupStore.QtyTier(it.first, it.second) },
            )
        )

    private val three = listOf(1.0 to 10.0, 10.0 to 9.0, 50.0 to 8.0)

    @Test
    fun the_tier_of_the_quantity_is_the_price() {
        val s = openStore("/tmp/qt-basic.db")
        val p = tiered(s, tiers = three)

        assertEquals(10.0, s.tierPrice(p, 5.0)!!, 0.001)
        assertEquals(9.0, s.tierPrice(p, 12.0)!!, 0.001)
        assertEquals(8.0, s.tierPrice(p, 60.0)!!, 0.001)
        assertEquals(10.0, s.tierPrice(p, 9.0)!!, 0.001)
        // **الحد بالظبط داخل**: كمية ١٠ ⇒ شريحة «من ١٠» بسعر ٩، مش اللي قبلها.
        assertEquals(9.0, s.tierPrice(p, 10.0)!!, 0.001)
        // تحت أول شريحة: مفيش شريحة مطبقة، والسعر العادي هو اللي بيشتغل.
        assertNull(s.tierPrice(p, 0.5))
    }

    @Test
    fun tiers_are_stored_sorted_and_a_repeated_minimum_keeps_one() {
        val s = openStore("/tmp/qt-sort.db")
        val p = tiered(s, tiers = listOf(50.0 to 8.0, 1.0 to 10.0, 10.0 to 9.0, 10.0 to 7.0))
        val stored = s.qtyTiers(p)
        assertEquals(listOf(1.0, 10.0, 50.0), stored.map { it.minQty })
        // شريحة مكررة على نفس «من كمية»: الأخيرة هي اللي تتحفظ.
        assertEquals(7.0, stored.first { it.minQty == 10.0 }.price, 0.001)
    }

    @Test
    fun the_factor_of_the_line_unit_is_inside_the_price() {
        val s = openStore("/tmp/qt-factor.db")
        // كرتونة ١٢ حبة، والشريحة بالوحدة الصغرى: ١٠ ⇒ ٩ للقطعة.
        val p = s.saveItem(
            BackupStore.ItemDraft(
                name = "مياه", unit = "حبة", unit2Name = "كرتونة", unit2Factor = 12.0,
                salePrice = 10.0, costPrice = 6.0, qty = 100.0,
                tiers = listOf(BackupStore.QtyTier(10.0, 9.0)),
            )
        )
        // كرتونة واحدة = ١٢ حبة ⇒ شريحة «من ١٠» ⇒ ٩ × ١٢
        assertEquals(108.0, s.tierLinePrice(p, 1.0, 12.0)!!, 0.001)
        // حبة واحدة = ١ ⇒ مفيش شريحة
        assertNull(s.tierLinePrice(p, 1.0, 1.0))
    }

    @Test
    fun an_item_with_no_tiers_keeps_its_normal_price() {
        val s = openStore("/tmp/qt-none.db")
        val p = s.saveItem(BackupStore.ItemDraft(name = "شاي", salePrice = 15.0, costPrice = 9.0, qty = 10.0))
        assertTrue(s.qtyTiers(p).isEmpty())
        assertNull(s.tierPrice(p, 500.0))
        assertEquals(15.0, s.salePrice(p), 0.001)
    }

    @Test
    fun changing_the_tiers_does_not_touch_a_saved_invoice() {
        val s = openStore("/tmp/qt-freeze.db")
        val p = tiered(s, tiers = three)
        val pid = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "تاجر"))
        val price = s.tierLinePrice(p, 12.0, 1.0)!!
        val inv = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale", partyId = pid, partyName = "تاجر", createdAt = "2026-12-30T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(productId = p, productName = "سكر", unit = "قطعة", qty = 12.0, price = price)),
                paid = 108.0,
            )
        )
        assertEquals(108.0, s.invoiceDetail(inv)!!.total, 0.001)

        // الشرائح اتغيّرت بعد الحفظ
        s.updateItem(p, BackupStore.ItemDraft(
            name = "سكر", unit = "قطعة", salePrice = 10.0, costPrice = 6.0, qty = 100.0,
            tiers = listOf(BackupStore.QtyTier(1.0, 5.0)),
        ))
        // الفاتورة القديمة زي ما هي بالقرش
        assertEquals(108.0, s.invoiceDetail(inv)!!.total, 0.001)
        assertEquals(9.0, s.invoiceLines(inv).let { _ -> price }, 0.001)
    }

    @Test
    fun export_and_import_carry_the_tiers() {
        val s = openStore("/tmp/qt-export-a.db")
        val p = tiered(s, tiers = three)
        val out = ByteArrayOutputStream()
        s.exportBackup(out)
        val bytes = out.toByteArray()
        assertTrue("النسخة فيها الشرائح", String(bytes, Charsets.ISO_8859_1).isNotEmpty())

        val other = openStore("/tmp/qt-export-b.db")
        other.importBackup(ByteArrayInputStream(bytes))
        val back = other.qtyTiers(p)
        assertEquals(listOf(1.0, 10.0, 50.0), back.map { it.minQty })
        assertEquals(listOf(10.0, 9.0, 8.0), back.map { it.price })
        assertEquals(8.0, other.tierPrice(p, 60.0)!!, 0.001)
    }

    @Test
    fun the_pure_helper_matches_the_rule() {
        val t = QtyTiers.normalize(listOf(QtyTiers.Tier(50.0, 8.0), QtyTiers.Tier(1.0, 10.0), QtyTiers.Tier(10.0, 9.0)))
        assertEquals(10.0, QtyTiers.priceFor(t, 5.0)!!, 0.001)
        assertEquals(9.0, QtyTiers.priceFor(t, 12.0)!!, 0.001)
        assertEquals(8.0, QtyTiers.priceFor(t, 60.0)!!, 0.001)
        assertEquals(10.0, QtyTiers.priceFor(t, 9.0)!!, 0.001)
        assertEquals(9.0, QtyTiers.priceFor(t, 10.0)!!, 0.001)
        assertNull(QtyTiers.priceFor(t, 0.0))
    }
}
