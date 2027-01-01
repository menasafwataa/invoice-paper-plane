package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **بحث الأطراف**: التطبيع العربي، البحث بأول الكلمة وبأي جزء منها، إن أول بحث وتاني بحث
 * بيدّوا نفس النتيجة، والفهرس بيتحدّث لوحده مع الإضافة والتعديل والحذف والاستيراد.
 *
 * القاعدة: النتيجة من الفهرس = النتيجة من `LIKE` على نفس البيانات، والاسم اللي في آخر الجدول
 * بيتلاقى زي اللي في أوله.
 */
class PartySearchTest {

    private lateinit var conn: Connection
    private lateinit var store: BackupStore

    private fun open(count: Int): BackupStore {
        val dir = File("/tmp/partysearch").apply { mkdirs() }
        val file = File(dir, "search.db")
        file.delete(); File(file.path + "-wal").delete()
        conn = DriverManager.getConnection("jdbc:sqlite:${file.path}")
        conn.createStatement().use { it.execute("PRAGMA journal_mode=WAL") }
        store = BackupStore(JdbcSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        conn.autoCommit = false
        conn.prepareStatement("INSERT INTO parties(id, kind, name, phone, opening_balance, balance) VALUES(?,?,?,?,0,0)").use { ps ->
            for (i in 0 until count) {
                ps.setString(1, "pc-$i")
                ps.setString(2, if (i % 50 == 0) "supplier" else "customer")
                ps.setString(3, "عميل رقم $i")
                ps.setString(4, "0100000$i")
                ps.addBatch()
            }
            ps.executeBatch()
        }
        // أسماء فيها اللي التطبيع بيعمل فيها حاجة، وآخر الجدول
        listOf(
            "pc-last1" to "إســلام سوبر ماركت الأسرة",
            "pc-last2" to "المتحدون للتجارة والتوزيع",
            "pc-last3" to "محمود عبد الرحمن المزالوة",
        ).forEach { (id, name) ->
            conn.prepareStatement("INSERT INTO parties(id, kind, name, phone, opening_balance, balance) VALUES(?,?,?,?,0,0)").use { ps ->
                ps.setString(1, id); ps.setString(2, "customer"); ps.setString(3, name); ps.setString(4, "0111")
                ps.executeUpdate()
            }
        }
        conn.commit()
        conn.autoCommit = true
        return store
    }

    private fun find(q: String, kind: String = "customer") = store.partiesPage(0, 50, kind, q).map { it.name }

    @Test
    fun arabic_normalisation_and_part_of_the_word() {
        open(20000)
        store.ensurePartyIndex()
        assertTrue("ألف مقصورة وتشكيل وتطويل", find("اسلام سوبر").contains("إســلام سوبر ماركت الأسرة"))
        assertTrue("كلمة في النص", find("ماركت").contains("إســلام سوبر ماركت الأسرة"))
        assertTrue("كلمة تانية", find("سوبر").contains("إســلام سوبر ماركت الأسرة"))
        assertTrue("اسم في آخر الجدول", find("المتحدون").contains("المتحدون للتجارة والتوزيع"))
        assertTrue("اسم في آخر الجدول ٢", find("المزالوة").contains("محمود عبد الرحمن المزالوة"))
        assertTrue("رقم في الآخر", find("عميل رقم 19999").contains("عميل رقم 19999"))
    }

    @Test
    fun first_and_second_search_give_the_same_rows() {
        open(20000)
        store.ensurePartyIndex()
        val q = "عميل رقم 1999"
        val first = store.partiesPage(0, 50, "customer", q).map { it.id }
        val second = store.partiesPage(0, 50, "customer", q).map { it.id }
        assertEquals("أول بحث وتاني بحث", first, second)
        assertTrue("فيه نتايج", first.isNotEmpty())
    }

    @Test
    fun the_index_follows_add_rename_and_delete() {
        open(2000)
        store.ensurePartyIndex()
        val id = store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "شركة الأمل للتجارة", phone = "0100"))
        assertTrue("طرف جديد اتلقى", find("الأمل").contains("شركة الأمل للتجارة"))

        store.updateParty(id, BackupStore.PartyDraft(kind = "customer", name = "مؤسسة النصر", phone = "0100"))
        assertTrue("الاسم القديم اختفى", find("الأمل").isEmpty())
        assertTrue("الاسم الجديد اتلقى", find("النصر").contains("مؤسسة النصر"))

        assertEquals("اتشال", null, store.deleteParty(id))
        assertTrue("بعد الحذف مفيش نتيجة", find("النصر").isEmpty())
    }

    @Test
    fun a_restored_backup_rebuilds_the_index() {
        open(2000)
        store.ensurePartyIndex()
        assertTrue(find("المتحدون").isNotEmpty())
        // الاستعادة/الاستيراد بيمسح الأطراف ويكتبها من جديد: الفهرس لازم يتبني تاني.
        conn.createStatement().use { st ->
            st.execute("DELETE FROM parties")
            st.execute("INSERT INTO parties(id, kind, name, phone, opening_balance, balance) VALUES('px-1','customer','شركة الفتح الجديدة','0100',0,0)")
        }
        store.setSetting("party_index_stale", "1")
        // نفس اللي بيحصل في الاستيراد: العلامة بتتمسح
        val meta = conn.createStatement()
        meta.execute("UPDATE meta SET value = '' WHERE key = 'party_index'")
        meta.close()
        assertTrue("الاسم الجديد بعد إعادة البناء", find("الفتح").contains("شركة الفتح الجديدة"))
        assertTrue("القديم راح", find("المتحدون").isEmpty())
    }
}
