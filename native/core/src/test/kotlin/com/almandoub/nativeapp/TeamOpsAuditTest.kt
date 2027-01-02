package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **كل تغيير في الفريق بيسجّل وبيصفّر الكاش** (٢ يناير ٢٠٢٧).
 *
 * كان الكاش في `StoreInfo.identity` بيتطابق على ختم الصلاحيات، والختم بيتغيّر في `setPermission`
 * **بس**. يعني تغيير وظيفة عضو أو قفله أو حذفه ما كانش بيفضّي الكاش: جهازه يفضل بالوظيفة القديمة
 * لحد ما التطبيق يتقفل ويفتح. وكمان `setMemberRole` (اللي الشاشة بتناديها) ما كانتش بتكتب في
 * سجل النشاط أصلًا.
 */
class TeamOpsAuditTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-teamops", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    @Test
    fun every_member_change_bumps_the_stamp_and_leaves_a_log() {
        val s = bench()
        val start = s.permissionStamp()

        val (id, error) = s.addMember(Role.OWNER, "مندوب", "01000000001", Role.REP.key)
        assertNull(error)
        val afterAdd = s.permissionStamp()
        assertNotEquals("إضافة عضو لازم تغيّر الختم", start, afterAdd)
        assertTrue("إضافة عضو لازم تتسجل", s.logFor("member-$id").isNotEmpty())

        assertNull(s.setMemberRole(Role.OWNER, id!!, Role.SUPERVISOR.key))
        val afterRole = s.permissionStamp()
        assertNotEquals("تغيير الوظيفة لازم يغيّر الختم", afterAdd, afterRole)
        assertTrue(
            "تغيير الوظيفة لازم يتسجل",
            s.logFor("member-$id").any { it.field == "الوظيفة" },
        )

        assertNull(s.setMemberLocked(Role.OWNER, id, true))
        val afterLock = s.permissionStamp()
        assertNotEquals("القفل لازم يغيّر الختم", afterRole, afterLock)

        // **تخصيص بالاسم**: بيتشال مع العضو، وإلا معرّف عضو قديم يرجّع صلاحياته
        assertNull(s.setPermission(Role.OWNER, "user", id, "profits", true))
        assertTrue(s.permissionRows().users.containsKey("$id:profits"))
        assertNull(s.removeMember(Role.OWNER, id, isSelf = false))
        assertNotEquals("حذف عضو لازم يغيّر الختم", afterLock, s.permissionStamp())
        assertFalse(
            "تخصيص العضو المحذوف لازم يتشال",
            s.permissionRows().users.containsKey("$id:profits"),
        )
        assertTrue(s.logFor("member-$id").isNotEmpty())
    }

    @Test
    fun creating_and_removing_a_role_bumps_the_stamp() {
        val s = bench()
        val start = s.permissionStamp()

        val (error, key) = s.addRole(Role.OWNER, "مندوب ميداني", emptyMap())
        assertNull(error)
        val afterAdd = s.permissionStamp()
        assertNotEquals("الوظيفة الجديدة بتكتب ٣٨ صف", start, afterAdd)

        assertNull(s.removeRole(Role.OWNER, key!!))
        assertNotEquals("حذف الوظيفة بيمسح صفوفها", afterAdd, s.permissionStamp())
    }
}
