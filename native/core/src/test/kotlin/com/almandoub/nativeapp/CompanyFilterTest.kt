package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **فلترة الشركة في شاشات ليها جداول لوحدها** (شيكات · عهدة · زيارات · مخازن).
 *
 * الحرّاس:
 * ١. شيك/عهدة/زيارة/مخزن اتحفظ في شركة ما بيظهرش في شركة تانية — لا في القايمة ولا في العدّاد
 *    ولا في الملخّص.
 * ٢. **الافتراضي ما بيتكسرش**: صف لسه ما اتختمش (`company_id` فاضي) بيتعرض، مش يختفي —
 *    مينا شغال بشركة واحدة، وصف قديم مختفي = شيك ضايع.
 */
class CompanyFilterTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-filter", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        conn.createStatement().use {
            it.execute("PRAGMA journal_mode=WAL")
            it.execute("PRAGMA synchronous=NORMAL")
        }
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun customer(s: BackupStore, name: String = "عميل"): String {
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = name))
        return s.dumpQuery("SELECT id FROM parties WHERE name = ?", listOf(name)).first()[0] as String
    }

    private fun secondCompany(s: BackupStore): String {
        val (err, id) = s.addCompany(Role.OWNER, "الشركة التانية", "", "")
        assertNull(err)
        assertNull(s.setCompany(Role.OWNER, id!!))
        return id
    }

    @Test
    fun every_screen_shows_only_the_active_company() {
        val s = bench()
        val party = customer(s, "عميل الشركة الأولى")

        val cheques = ChequeStore(s.sql, s)
        assertNull(cheques.save(ChequeStore.Draft(party, "عميل", 500.0, "123", "بنك", "2027-02-01")))
        val custody = CustodyStore(s.sql, s)
        s.saveMember("مندوب", "01000000000", Role.REP.key, id = "member-1")
        assertNull(custody.save(CustodyStore.Draft("member-1", CustodyStore.GIVE, 300.0)))
        val visits = VisitStore(s.sql, s)
        assertNull(visits.save(VisitStore.Draft(party, "عميل", visitedAt = "2027-01-05T10:00:00Z")))
        val warehouses = WarehouseStore(s.sql, s)
        val w1 = java.util.UUID.randomUUID().toString()
        val w2 = java.util.UUID.randomUUID().toString()
        assertNull(warehouses.saveWarehouse("الرئيسي", WarehouseStore.MAIN, null, w1))
        assertNull(warehouses.saveWarehouse("العربية", WarehouseStore.VEHICLE, null, w2))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", unit = "قطعة", salePrice = 10.0, qty = 20.0))
        val t = java.util.UUID.randomUUID().toString()
        assertNull(warehouses.requestTransfer(WarehouseStore.TransferDraft(w1, w2, item, 5.0), t))

        // ---- في الشركة الأولى: كل حاجة باينة
        assertEquals("شيكات", 1, cheques.count())
        assertEquals("ملخّص الشيكات", 500.0, cheques.summary().pending, 0.001)
        assertEquals("عهدة", 1, custody.count())
        assertEquals("زيارات", 1, visits.count())
        assertEquals("مخازن", 2, warehouses.warehouses().size)
        assertEquals("تحويلات", 1, warehouses.transferCount())
        assertEquals("إجمالي الأصناف", 20.0, warehouses.companyTotal(), 0.001)

        // ---- شركة تانية: صفر في كل حاجة
        secondCompany(s)
        assertEquals("شيكات", 0, cheques.count())
        assertEquals("ملخّص الشيكات", 0.0, cheques.summary().pending, 0.001)
        assertEquals("عهدة", 0, custody.count())
        assertEquals("زيارات", 0, visits.count())
        assertEquals("مخازن", 0, warehouses.warehouses().size)
        assertEquals("تحويلات", 0, warehouses.transferCount())
        assertEquals("إجمالي الأصناف", 0.0, warehouses.companyTotal(), 0.001)

        // ---- رجوع للشركة الأولى: كل حاجة رجعت
        assertNull(s.setCompany(Role.OWNER, DEFAULT_COMPANY_ID))
        assertEquals("شيكات", 1, cheques.count())
        assertEquals("عهدة", 1, custody.count())
        assertEquals("زيارات", 1, visits.count())
        assertEquals("مخازن", 2, warehouses.warehouses().size)
    }

    /** **الافتراضي ما بيتكسرش**: صف لسه ما اتختمش بيتعرض في أي شركة. */
    @Test
    fun an_unstamped_row_is_never_hidden() {
        val s = bench()
        val party = customer(s, "عميل")
        val cheques = ChequeStore(s.sql, s)
        assertNull(cheques.save(ChequeStore.Draft(party, "عميل", 80.0, null, null, "2027-02-01")))
        // صف قديم: اتكتب قبل الختم
        s.sql.exec("UPDATE cheques SET company_id = NULL")

        assertEquals("باين في شركته", 1, cheques.count())
        secondCompany(s)
        assertEquals("وباين في الشركة التانية كمان — مش مختفي", 1, cheques.count())
    }
}
