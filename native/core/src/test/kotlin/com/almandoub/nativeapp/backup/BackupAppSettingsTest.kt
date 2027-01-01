package com.almandoub.nativeapp.backup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import javax.imageio.ImageIO

class BackupAppSettingsTest {
    @Test fun company_paper_printer_and_logo_round_trip_and_logo_opens() {
        val imageOut = ByteArrayOutputStream()
        ImageIO.write(BufferedImage(2, 2, BufferedImage.TYPE_INT_ARGB), "png", imageOut)
        val originalLogo = imageOut.toByteArray()
        val printer = JSONObject()
            .put("current", "bt:printer-1")
            .put("profile:bt:printer-1", "{\"transport\":\"BLUETOOTH\",\"address\":\"printer-1\"}")
        val snapshot = BackupAppSettings.Snapshot(
            storeName = "متجر مينا",
            storePhone = "+201234567890",
            paperTemplate = "invoice-template-v2",
            storeAddress = "القاهرة",
            printerPreferences = printer,
            logoBytes = originalLogo,
        )

        val restored = BackupAppSettings.decode(BackupAppSettings.encode(snapshot))

        assertEquals("متجر مينا", restored.storeName)
        assertEquals("+201234567890", restored.storePhone)
        assertEquals("invoice-template-v2", restored.paperTemplate)
        assertEquals("القاهرة", restored.storeAddress)
        assertEquals("bt:printer-1", restored.printerPreferences.optString("current"))
        assertEquals(printer.getString("profile:bt:printer-1"), restored.printerPreferences.getString("profile:bt:printer-1"))
        assertTrue(originalLogo.contentEquals(restored.logoBytes!!))
        assertNotNull("اللوجو بعد الاستعادة لازم يفضل صورة قابلة للفتح", ImageIO.read(ByteArrayInputStream(restored.logoBytes)))
    }

    @Test fun app_settings_survive_the_backup_manifest_and_core_import() {
        val dir = TestDb.tempDir()
        val source = TestDb.open(java.io.File(dir, "source.db"))
        val snapshot = BackupAppSettings.Snapshot(
            storeName = "المحل",
            storePhone = "0100",
            paperTemplate = "template-v1",
            storeAddress = "العنوان",
            printerPreferences = JSONObject().put("current", "printer-1").put("profile:printer-1", "profile-data"),
            logoBytes = byteArrayOf(1, 2, 3),
        )
        val encoded = BackupAppSettings.encode(snapshot)
        source.store.setBackupAppSettings(encoded)
        val file = java.io.File(dir, "backup.json.gz")
        val written = BackupWriter(source.store, dir, "test", "jvm", source.sql).writeToFile(file)
        assertTrue(written.problems.joinToString(), written.ok)
        val checked = BackupFile.read(file)
        assertEquals(encoded.length(), checked.numbers.count("app_settings"))
        assertTrue(checked.numbers.checksums.containsKey("app_settings"))
        assertNotNull(checked.appSettings)

        val target = TestDb.open(java.io.File(dir, "target.db"))
        file.inputStream().use { target.store.importBackup(it) }
        val restored = BackupAppSettings.decode(target.store.backupAppSettings()!!)
        assertEquals("المحل", restored.storeName)
        assertEquals("0100", restored.storePhone)
        assertEquals("template-v1", restored.paperTemplate)
        assertEquals("العنوان", restored.storeAddress)
        assertEquals("printer-1", restored.printerPreferences.optString("current"))
        assertTrue(byteArrayOf(1, 2, 3).contentEquals(restored.logoBytes!!))
        source.close()
        target.close()
        dir.deleteRecursively()
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejects_logo_over_five_megabytes() {
        BackupAppSettings.encode(
            BackupAppSettings.Snapshot("", "", null, "", JSONObject(), ByteArray(BackupAppSettings.MAX_LOGO_BYTES + 1)),
        )
    }
}
