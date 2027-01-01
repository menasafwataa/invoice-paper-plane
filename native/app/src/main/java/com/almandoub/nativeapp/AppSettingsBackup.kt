package com.almandoub.nativeapp

import android.content.Context
import com.almandoub.nativeapp.backup.BackupAppSettings
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/** Captures only account presentation and printer preferences, never device role or license state. */
object AppSettingsBackup {
    private const val STORE_PREFS = "almandoub-native-prefs"
    private const val PRINTER_PREFS = "almandoub-printer"
    private const val LOGO_KEY = "store_logo_path"

    fun capture(context: Context): JSONObject {
        val app = context.applicationContext
        val store = app.getSharedPreferences(STORE_PREFS, Context.MODE_PRIVATE)
        // ترقية إعدادات الطابعة القديمة إلى بروفايل قبل جمع كل إعدادات الطابعة.
        com.almandoub.nativeapp.printing.PrinterStore.config(app)
        val printer = app.getSharedPreferences(PRINTER_PREFS, Context.MODE_PRIVATE)
        val logoPath = store.getString(LOGO_KEY, null)
        val logo = logoPath?.let { path ->
            val file = File(path)
            if (!file.exists()) null else {
                require(file.length() <= BackupAppSettings.MAX_LOGO_BYTES) { "اللوجو أكبر من ٥ ميجا" }
                file.readBytes()
            }
        }
        val printerValues = JSONObject()
        for ((key, value) in printer.all.toSortedMap()) {
            if (key == "current" || key.startsWith("profile:")) printerValues.put(key, value)
        }
        return BackupAppSettings.encode(
            BackupAppSettings.Snapshot(
                storeName = StoreInfo.name(app),
                storePhone = StoreInfo.phone(app),
                paperTemplate = store.getString("paper_template", null),
                storeAddress = PaperSettings.address(app),
                printerPreferences = printerValues,
                logoBytes = logo,
            ),
        )
    }

    fun restore(context: Context, value: JSONObject) {
        val app = context.applicationContext
        val snapshot = BackupAppSettings.decode(value)
        val store = app.getSharedPreferences(STORE_PREFS, Context.MODE_PRIVATE)
        val printer = app.getSharedPreferences(PRINTER_PREFS, Context.MODE_PRIVATE)
        val oldLogoPath = store.getString(LOGO_KEY, null)

        val logoPath = snapshot.logoBytes?.let { bytes ->
            val bitmap = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                ?: throw IllegalArgumentException("اللوجو في النسخة مش صورة قابلة للفتح")
            bitmap.recycle()
            val target = File(app.filesDir, "store-logo-restored-${System.nanoTime()}.png")
            val temporary = File(app.filesDir, target.name + ".tmp")
            FileOutputStream(temporary).use { output ->
                output.write(bytes)
                output.fd.sync()
            }
            if (!temporary.renameTo(target)) {
                temporary.delete()
                throw IllegalStateException("مش قادر أحفظ ملف اللوجو المستعاد")
            }
            target.absolutePath
        }

        val editor = store.edit()
            .putString("store_name", snapshot.storeName)
            .putString("store_phone", snapshot.storePhone)
            .putString("store_address", snapshot.storeAddress)
        if (snapshot.paperTemplate == null) editor.remove("paper_template")
        else editor.putString("paper_template", snapshot.paperTemplate)
        if (logoPath == null) editor.remove(LOGO_KEY) else editor.putString(LOGO_KEY, logoPath)
        if (!editor.commit()) throw IllegalStateException("مش قادر أحفظ إعدادات المحل والورق")

        val printerEditor = printer.edit().clear()
        for (key in snapshot.printerPreferences.keys().asSequence().toList()) {
            when (val item = snapshot.printerPreferences.opt(key)) {
                is String -> printerEditor.putString(key, item)
                is Boolean -> printerEditor.putBoolean(key, item)
                is Int -> printerEditor.putInt(key, item)
                is Long -> printerEditor.putLong(key, item)
                is Float -> printerEditor.putFloat(key, item)
                is Double -> printerEditor.putFloat(key, item.toFloat())
                null, JSONObject.NULL -> Unit
                else -> throw IllegalArgumentException("نوع إعداد طابعة غير مدعوم")
            }
        }
        if (!printerEditor.commit()) throw IllegalStateException("مش قادر أحفظ بروفايلات الطابعات")
        if (oldLogoPath != null && oldLogoPath != logoPath) {
            val oldLogo = File(oldLogoPath)
            if (oldLogo.canonicalFile.parentFile == app.filesDir.canonicalFile) oldLogo.delete()
        }
    }
}
