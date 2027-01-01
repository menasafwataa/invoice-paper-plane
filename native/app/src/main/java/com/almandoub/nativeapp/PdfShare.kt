package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.core.content.FileProvider
import com.almandoub.nativeapp.printing.PrinterStore
import com.almandoub.nativeapp.printing.Sheet
import com.almandoub.nativeapp.printing.SheetPdf
import java.io.File

/**
 * **مشاركة المستند كـPDF** — الفاتورة والسند والكشف.
 *
 * الورقة نفسها اللي البرنامج بيطبعها بالحرف: HTML واحد من `Paper` (`printHtml` · `voucherHtml` ·
 * `statementHtml`)، وبيتحوّل PDF بنفس المسار المستخدم في الطباعة على الشبكة (`SheetPdf`)، فالأرقام
 * والسطور واللوجو ما بيتغيّروش حرف بين الطباعة والمشاركة.
 *
 * الملف بيتكتب في كاش التطبيق وبيتبعت كـ`content://` من `FileProvider` — أندرويد بيرفض `file://`
 * على ٧+ (`FileUriExposedException`)، والمشاركة بتفتح قائمة التطبيقات زي أي مشاركة تانية
 * (واتساب · تيليجرام · بريد · درايف).
 *
 * **مفيش إنترنت في المسار ده**: WebView مخفي + `PdfDocument` على التليفون.
 */
object PdfShare {

    /** يجهّز الـPDF من الورقة ويفتح قائمة المشاركة. لازم يتنادى من الخيط الرئيسي (WebView). */
    fun share(activity: Activity, html: String, fileName: String, title: String = "مشاركة PDF") {
        SheetPdf.render(activity, html, Sheet.page(PrinterStore.config(activity))) { file ->
            if (file == null || file.length() <= 0L) {
                Toast.makeText(
                    activity,
                    "مش قادر أجهّز ملف الـPDF — جرّب «طباعة» واختار «حفظ كـPDF».",
                    Toast.LENGTH_LONG,
                ).show()
                return@render
            }
            send(activity, named(file, fileName), title)
        }
    }

    /**
     * **اسم الملف بيبان للعميل** — «فاتورة-L-CS-16730.pdf» مش «almandoub-sheet-1736…pdf».
     * أي حرف ممنوع في أسماء الملفات بيتشال، والاسم الفاضي بيرجع لاسم عام.
     */
    private fun named(file: File, name: String): File {
        val safe = name.replace(Regex("""[\\/:*?"<>|\n\r\t]"""), "-").trim().ifBlank { "مستند" }
        val target = File(file.parentFile, "$safe.pdf")
        return try {
            file.copyTo(target, overwrite = true)
            file.delete()
            target
        } catch (e: Throwable) {
            // لو النسخ فشل (مساحة مثلًا) بنشارك الملف المؤقت زي ما هو — الاسم أحسن من مفيش مشاركة.
            file
        }
    }

    private fun send(activity: Activity, file: File, title: String) {
        try {
            // **المجلد الوحيد المتشارك** (١ يناير ٢٠٢٧): الملف بيتنقل لـ`cache/share/` الأول،
            // فالـprovider مش بيدّي أي تطبيق أي ملف تاني في الكاش.
            val shared = ShareCache.stage(activity, file)
            val uri: Uri = FileProvider.getUriForFile(activity, activity.packageName + ".files", shared)
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = "application/pdf"
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, file.nameWithoutExtension)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(Intent.createChooser(intent, title))
        } catch (e: Throwable) {
            Toast.makeText(
                activity,
                "مشاركة الملف فشلت: " + (e.message ?: e.javaClass.simpleName),
                Toast.LENGTH_LONG,
            ).show()
        }
    }
}
