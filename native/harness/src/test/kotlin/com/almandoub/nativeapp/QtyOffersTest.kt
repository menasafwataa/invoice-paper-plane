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
 * **عروض الكميات** (نسبة/مبلغ/هدية) — نفس عروض البرنامج القديم:
 * حد كمية + خصم نسبة، أو خصم مبلغ، أو وحدات هدية. الأقوى واحد بس بيتطبق،
 * والهدية سطر بسعر صفر مش بيدخل الإجمالي.
 */
class QtyOffersTest {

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

    private fun item(s: BackupStore, offers: List<BackupStore.QtyOffer>, tiers: List<BackupStore.QtyTier> = emptyList()): String =
        s.saveItem(
            BackupStore.ItemDraft(
                name = "سكر", unit = "قطعة", salePrice = 10.0, costPrice = 6.0, qty = 500.0,
                tiers = tiers, offers = offers,
            )
        )

    private fun pct(min: Double, v: Double) = BackupStore.QtyOffer(min, "percent", v)
    private fun amt(min: Double, v: Double) = BackupStore.QtyOffer(min, "amount", v)
    private fun bonus(min: Double, v: Double) = BackupStore.QtyOffer(min, "bonus", v)

    @Test
    fun a_percent_offer_becomes_the_line_discount() {
        val s = openStore("/tmp/of-pct.db")
        val p = item(s, listOf(pct(10.0, 5.0)))
        // ١٢ × ١٠ = ١٢٠، عرض «من ١٠ ⇒ ٥٪» ⇒ خصم ٦
        val a = s.offerFor(p, 12.0, 1.0, 10.0)!!
        assertEquals("percent", a.discountKind)
        assertEquals(5.0, a.discountValue, 0.0)
        // أقل من الحد: مفيش عرض
        assertNull(s.offerFor(p, 9.0, 1.0, 10.0))
    }

    @Test
    fun an_amount_offer_becomes_a_line_discount_in_money() {
        val s = openStore("/tmp/of-amt.db")
        val p = item(s, listOf(amt(10.0, 50.0)))
        val a = s.offerFor(p, 12.0, 1.0, 10.0)!!
        assertEquals("amount", a.discountKind)
        assertEquals(50.0, a.discountValue, 0.0)
    }

    @Test
    fun the_strongest_offer_applies_and_only_one() {
        val s = openStore("/tmp/of-best.db")
        // ١٢ × ١٠ = ١٢٠: نسبة ٥٪ = ٦، مبلغ ٥٠ = ٥٠ ⇒ الأقوى المبلغ
        val p = item(s, listOf(pct(10.0, 5.0), amt(10.0, 50.0)))
        val a = s.offerFor(p, 12.0, 1.0, 10.0)!!
        assertEquals("amount", a.discountKind)
        assertEquals(50.0, a.discountValue, 0.0)
    }

    @Test
    fun a_bonus_offer_gives_free_units() {
        val s = openStore("/tmp/of-bonus.db")
        val p = item(s, listOf(bonus(10.0, 2.0)))
        // ٢٥ قطعة ⇒ بلوكين كاملين × ٢ هدية = ٤
        val a = s.offerFor(p, 25.0, 1.0, 10.0)!!
        assertEquals(4.0, a.bonusUnits, 0.0)
        assertNull(a.discountKind)
        // ٩ قطع ⇒ مفيش هدية
        assertNull(s.offerFor(p, 9.0, 1.0, 10.0))
    }

    @Test
    fun the_tier_sets_the_price_then_the_offer_discounts_it() {
        val s = openStore("/tmp/of-tier.db")
        // شريحة: من ١٠ ⇒ ٩. عرض: من ١٠ ⇒ ١٠٪.
        val p = item(s, listOf(pct(10.0, 10.0)), listOf(BackupStore.QtyTier(10.0, 9.0)))
        val price = s.tierLinePrice(p, 12.0, 1.0)!!
        assertEquals(9.0, price, 0.0)
        val a = s.offerFor(p, 12.0, 1.0, price)!!
        // العرض بيتحسب على السعر بعد الشريحة: ١٢ × ٩ = ١٠٨، خصم ١٠٪ = ١٠٫٨
        assertEquals("percent", a.discountKind)
        assertEquals(10.0, a.discountValue, 0.0)
    }

    @Test
    fun the_gift_line_is_free_and_does_not_change_the_total() {
        val s = openStore("/tmp/of-gift.db")
        val p = item(s, listOf(bonus(10.0, 1.0)))
        val pid = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "تاجر"))
        val applied = s.offerFor(p, 20.0, 1.0, 10.0)!!
        assertEquals(2.0, applied.bonusUnits, 0.0)
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale", partyId = pid, partyName = "تاجر", createdAt = "2026-12-30T10:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(productId = p, productName = "سكر", unit = "قطعة", qty = 20.0, price = 10.0),
                    // سطر الهدية: نفس الصنف، سعر صفر
                    BackupStore.DraftLine(productId = p, productName = "سكر (هدية)", unit = "قطعة", qty = 2.0, price = 0.0, promoName = applied.label),
                ),
                paid = 200.0,
            )
        )
        val d = s.invoiceDetail(id)!!
        assertEquals(200.0, d.total, 0.0)
        assertEquals(2, d.lines.size)
        assertEquals(0.0, d.lines[1].total, 0.0)
        assertEquals(applied.label, d.lines[1].promoName)
    }

    @Test
    fun offers_survive_export_and_import() {
        val s = openStore("/tmp/of-export.db")
        val p = item(s, listOf(pct(10.0, 5.0), bonus(50.0, 1.0)), listOf(BackupStore.QtyTier(10.0, 9.0)))
        val out = ByteArrayOutputStream()
        s.exportBackup(out)
        val other = openStore("/tmp/of-export-b.db")
        other.importBackup(ByteArrayInputStream(out.toByteArray()))
        val back = other.qtyOffers(p)
        assertEquals(2, back.size)
        assertEquals(listOf("percent", "bonus"), back.map { it.kind })
        assertEquals(5.0, other.offerFor(p, 12.0, 1.0, 10.0)!!.discountValue, 0.0)
        assertEquals(9.0, other.tierPrice(p, 12.0)!!, 0.0)
    }

    @Test
    fun an_item_with_no_offers_is_untouched() {
        val s = openStore("/tmp/of-none.db")
        val p = s.saveItem(BackupStore.ItemDraft(name = "شاي", salePrice = 15.0, costPrice = 9.0, qty = 10.0))
        assertTrue(s.qtyOffers(p).isEmpty())
        assertNull(s.offerFor(p, 100.0, 1.0, 15.0))
    }

    @Test
    fun the_helper_picks_the_strongest_and_labels_it() {
        val list = QtyOffers.normalize(listOf(QtyOffers.Offer(10.0, "percent", 5.0), QtyOffers.Offer(10.0, "amount", 50.0)))
        val best = QtyOffers.best(list, 12.0, 120.0, 10.0)!!
        assertEquals("amount", best.kind)
        assertEquals("10+ يبقى 5٪", QtyOffers.label(QtyOffers.Offer(10.0, "percent", 5.0)))
        assertEquals("10+ يبقى -50", QtyOffers.label(QtyOffers.Offer(10.0, "amount", 50.0)))
        assertEquals("10 + 2 هدية", QtyOffers.label(QtyOffers.Offer(10.0, "bonus", 2.0)))
    }
}
