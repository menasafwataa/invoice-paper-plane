package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **الإجماليات فوق القوايم بتتبع الفلتر** (قرار مينا ١ يناير ٢٠٢٧): العدد والإجمالي اللي فوق
 * قايمة الأطراف والأصناف بيقولوا اللي معروض على الشاشة، مش كل الجدول.
 */
class FilteredTotalsTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-totals", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return store
    }

    @Test
    fun partySummaryFollowsTheFilter() {
        val s = bench()
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عليه ٥٠٠", openingBalance = 500.0))
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عليه ٣٠٠", openingBalance = 300.0))
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "ليه ٢٠٠", openingBalance = -200.0))
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "متصفّي", openingBalance = 0.0))
        s.saveParty(BackupStore.PartyDraft(kind = "supplier", name = "مورد", openingBalance = 999.0))

        // من غير فلتر: كل عملاء النوع
        val all = s.partyTotalsFiltered(BackupStore.PartyFilter(kind = "customer"))
        assertEquals("٤ عملاء", 4, all.second)
        assertEquals("مجموع الأرصدة ٦٠٠", 600.0, all.first, 0.001)

        // «عليهم فلوس» بس
        val debtors = s.partyTotalsFiltered(BackupStore.PartyFilter(kind = "customer", balance = "debtor"))
        assertEquals("اتنين عليهم فلوس", 2, debtors.second)
        assertEquals("مجموعهم ٨٠٠", 800.0, debtors.first, 0.001)

        // «لهم فلوس» بس
        val creditors = s.partyTotalsFiltered(BackupStore.PartyFilter(kind = "customer", balance = "creditor"))
        assertEquals("واحد ليه", 1, creditors.second)
        assertEquals("-٢٠٠", -200.0, creditors.first, 0.001)

        // وبالبحث بالاسم كمان
        val searched = s.partyTotalsFiltered(BackupStore.PartyFilter(kind = "customer", query = "عليه"))
        assertEquals("اللي اسمه فيه «عليه»", 2, searched.second)
        assertEquals(800.0, searched.first, 0.001)

        // وإجمالي النوع من غير فلتر زي الأول
        assertEquals("الموردين لوحدهم", 999.0, s.partyTotals("supplier").first, 0.001)
    }

    @Test
    fun itemCountFollowsTheFilterAndTheSearch() {
        val s = bench()
        s.saveItem(BackupStore.ItemDraft(name = "شاي", salePrice = 10.0))
        s.saveItem(BackupStore.ItemDraft(name = "قهوة", salePrice = 10.0))
        s.saveItem(BackupStore.ItemDraft(name = "سكر", salePrice = 10.0))

        assertEquals("كل الأصناف", 3, s.countItemsFiltered(BackupStore.ItemFilter()))
        assertEquals("بحث بالاسم", 1, s.countItemsFiltered(BackupStore.ItemFilter(query = "قهوة")))
        assertEquals("بحث ملهوش نتيجة", 0, s.countItemsFiltered(BackupStore.ItemFilter(query = "مكرونة")))
    }

    /** **قيمة المخزون** = كمية × تكلفة، بنفس الفلتر — والتكلفة المجهولة صفر في القيمة بس. */
    @Test
    fun itemValueFollowsTheFilter() {
        val s = bench()
        s.saveItem(BackupStore.ItemDraft(name = "شاي", salePrice = 20.0, costPrice = 10.0, qty = 5.0))
        s.saveItem(BackupStore.ItemDraft(name = "قهوة", salePrice = 20.0, costPrice = 4.0, qty = 3.0))
        s.saveItem(BackupStore.ItemDraft(name = "سكر", salePrice = 20.0, costPrice = 0.0, qty = 2.0))

        val all = s.itemValueTotals(BackupStore.ItemFilter())
        assertEquals("٣ أصناف", 3, all.second)
        assertEquals("٥×١٠ + ٣×٤ + ٢×٠ = ٦٢", 62.0, all.first, 0.001)

        val searched = s.itemValueTotals(BackupStore.ItemFilter(query = "قهوة"))
        assertEquals(1, searched.second)
        assertEquals(12.0, searched.first, 0.001)
    }
}
