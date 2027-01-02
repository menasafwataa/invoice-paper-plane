package com.almandoub.nativeapp

import android.content.Intent
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **كل شاشة في الكود معلنة في المانيfest** (٢ يناير ٢٠٢٧).
 *
 * العيب اللي مينا لقاه: `ImportActivity` و`TemplateActivity` و`PrintingSettingsActivity` و
 * `RepCommissionsActivity` كانوا موجودين ككود ومش معلنين، فكل `startActivity` عليهم كان بيرمي
 * `ActivityNotFoundException` — الزرار يبان ميت والتطبيق يقع.
 *
 * التست بيسأل `PackageManager` عن كل كلاس شاشة: لو مش معلن، `resolveActivity` بترجع null.
 * **أي شاشة جديدة تتضاف للقايمة دي** — دي شبكة الأمان.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ManifestCoverageTest {

    private val screens = listOf(
        "com.almandoub.nativeapp.AboutActivity",
        "com.almandoub.nativeapp.ActivityLogActivity",
        "com.almandoub.nativeapp.BackupActivity",
        "com.almandoub.nativeapp.BarcodeScanActivity",
        "com.almandoub.nativeapp.CalculatorActivity",
        "com.almandoub.nativeapp.ChequesActivity",
        "com.almandoub.nativeapp.CustodyActivity",
        "com.almandoub.nativeapp.DiagnosticsActivity",
        "com.almandoub.nativeapp.DocumentActivity",
        "com.almandoub.nativeapp.DocumentsActivity",
        "com.almandoub.nativeapp.ExcelExportActivity",
        "com.almandoub.nativeapp.ExpensesActivity",
        "com.almandoub.nativeapp.ExpiryReportActivity",
        "com.almandoub.nativeapp.FirstOpenActivity",
        "com.almandoub.nativeapp.ImportActivity",
        "com.almandoub.nativeapp.InventoryActivity",
        "com.almandoub.nativeapp.InvoiceActivity",
        "com.almandoub.nativeapp.ItemActivity",
        "com.almandoub.nativeapp.ItemEditActivity",
        "com.almandoub.nativeapp.ItemsCatalogActivity",
        "com.almandoub.nativeapp.JoinActivity",
        "com.almandoub.nativeapp.LabelActivity",
        "com.almandoub.nativeapp.LicenseMoveActivity",
        "com.almandoub.nativeapp.MainActivity",
        "com.almandoub.nativeapp.MessagesActivity",
        "com.almandoub.nativeapp.NewDocumentActivity",
        "com.almandoub.nativeapp.NewInvoiceActivity",
        "com.almandoub.nativeapp.PartiesActivity",
        "com.almandoub.nativeapp.PartyActivity",
        "com.almandoub.nativeapp.PartyEditActivity",
        "com.almandoub.nativeapp.PermissionsActivity",
        "com.almandoub.nativeapp.PhotosActivity",
        "com.almandoub.nativeapp.PriceListsActivity",
        "com.almandoub.nativeapp.PrintHubActivity",
        "com.almandoub.nativeapp.printing.PrintingSettingsActivity",
        "com.almandoub.nativeapp.ProgramSettingsActivity",
        "com.almandoub.nativeapp.RepCommissionsActivity",
        "com.almandoub.nativeapp.ReportScreenActivity",
        "com.almandoub.nativeapp.ReportsActivity",
        "com.almandoub.nativeapp.SecurityActivity",
        "com.almandoub.nativeapp.LockActivity",
        "com.almandoub.nativeapp.SettingsActivity",
        "com.almandoub.nativeapp.ShoppingListActivity",
        "com.almandoub.nativeapp.TeamActivity",
        "com.almandoub.nativeapp.TemplateActivity",
        "com.almandoub.nativeapp.VisitsActivity",
        "com.almandoub.nativeapp.VoiceOrderActivity",
        "com.almandoub.nativeapp.VoucherActivity",
        "com.almandoub.nativeapp.VouchersActivity",
        "com.almandoub.nativeapp.WarehousesActivity"
    )

    @Test
    fun every_screen_is_declared_in_the_manifest() {
        val ctx = RuntimeEnvironment.getApplication()
        val missing = ArrayList<String>()
        for (name in screens) {
            val cls = try { Class.forName(name) } catch (e: Throwable) { missing.add("$name (مش موجود ككود)"); continue }
            val intent = Intent().setClassName(ctx.packageName, name)
            val resolved = ctx.packageManager.resolveActivity(intent, 0)
            if (resolved == null) missing.add(name)
        }
        assertTrue("شاشات مش معلنة في المانيfest: $missing", missing.isEmpty())
    }
}
