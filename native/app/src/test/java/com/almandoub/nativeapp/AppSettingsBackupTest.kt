package com.almandoub.nativeapp

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.content.Context
import com.almandoub.nativeapp.printing.PrinterConfig
import com.almandoub.nativeapp.printing.PrinterStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File
import java.io.FileOutputStream

@RunWith(RobolectricTestRunner::class)
class AppSettingsBackupTest {
    @Test fun restores_store_name_template_printer_profile_and_openable_logo() {
        val context = org.robolectric.RuntimeEnvironment.getApplication()
        val store = context.getSharedPreferences("almandoub-native-prefs", android.content.Context.MODE_PRIVATE)
        val printerPrefs = context.getSharedPreferences("almandoub-printer", android.content.Context.MODE_PRIVATE)
        store.edit().clear().commit()
        printerPrefs.edit().clear().commit()

        StoreInfo.save(context, "متجر مينا", "+201234567890")
        PaperSettings.saveTemplate(context, PaperTemplate.DEFAULT.withFont(PaperFont.LARGE))
        PaperSettings.setAddress(context, "القاهرة")
        PrinterStore.save(context, PrinterConfig.forNewPrinter().copy(address = "printer-1", name = "طابعة مينا"))
        val sourceLogo = File(context.filesDir, "source-logo.png")
        FileOutputStream(sourceLogo).use { output ->
            Bitmap.createBitmap(3, 2, Bitmap.Config.ARGB_8888).apply {
                eraseColor(Color.BLUE)
                compress(Bitmap.CompressFormat.PNG, 100, output)
                recycle()
            }
        }
        PaperSettings.setLogo(context, sourceLogo.absolutePath)
        val savedTemplate = PaperSettings.template(context).encode()
        val appSettings = AppSettingsBackup.capture(context)

        store.edit().clear().commit()
        printerPrefs.edit().clear().commit()
        sourceLogo.delete()
        AppSettingsBackup.restore(context, appSettings)

        assertEquals("متجر مينا", StoreInfo.name(context))
        assertEquals("+201234567890", StoreInfo.phone(context))
        assertEquals(savedTemplate, PaperSettings.template(context).encode())
        assertEquals("القاهرة", PaperSettings.address(context))
        assertEquals("printer-1", PrinterStore.config(context).address)
        val restoredLogoPath = PaperSettings.logoPath(context)
        assertNotNull("مسار اللوجو محفوظ", restoredLogoPath)
        val bitmap = BitmapFactory.decodeFile(restoredLogoPath)
        assertNotNull("ملف اللوجو المستعاد قابل للفتح", bitmap)
        bitmap?.recycle()
    }
}
