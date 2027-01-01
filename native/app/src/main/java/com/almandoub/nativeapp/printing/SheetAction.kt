package com.almandoub.nativeapp.printing

import android.app.Activity
import android.content.Context
import android.print.PrintManager
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import com.almandoub.nativeapp.Tokens

/**
 * **«طباعة A4»** — دوسة واحدة بتسأل: شاشة الموبايل (زي دلوقتي، الافتراضي) ولا طابعة الورق
 * المتسجلة في البروفايل؟
 *
 * - شاشة الموبايل: نفس المسار القديم بالحرف (WebView + شاشة طباعة أندرويد).
 * - طابعة متسجلة على الشبكة: الورقة بتتحول PDF وتتبعت **مباشرة** بـIPP (منفذ ٦٣١) أو Raw ٩١٠٠.
 * - طابعة USB: الـPDF بيروح لشاشة الطباعة في أندرويد (خدمة الطباعة هي اللي بتكلم الطابعة).
 *
 * مفيش إنترنت في أي مسار: التليفون بيكلم الطابعة على الشبكة المحلية أو الكابل.
 */
object SheetAction {

    /** بيفتح الاختيار (أو يمشي على المسار الوحيد المتاح) ويطبع الورقة [html]. */
    fun print(activity: Activity, html: String, jobName: String = "almandoub-a4") {
        val config = PrinterStore.config(activity)
        if (Sheet.route(config) == PrintRoute.PHONE) {
            phonePrint(activity, html, jobName)
            return
        }
        val printerName = config.name.ifBlank { "طابعة A4" }
        Tokens.dialog(activity)
            .setTitle("طباعة A4")
            .setMessage("تحب تطبع فين؟")
            .setPositiveButton(printerName) { _, _ -> toPrinter(activity, html, config, jobName) }
            .setNegativeButton("شاشة الموبايل") { _, _ -> phonePrint(activity, html, jobName) }
            .show()
    }

    /** المسار القديم: شاشة طباعة أندرويد (وهي اللي بتطبع على USB كمان). */
    fun phonePrint(activity: Activity, html: String, jobName: String = "almandoub-a4") {
        val web = WebView(activity)
        web.settings.javaScriptEnabled = false
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                val manager = activity.getSystemService(Context.PRINT_SERVICE) as? PrintManager ?: return
                val adapter = view.createPrintDocumentAdapter(jobName)
                manager.print(jobName, adapter, null)
            }
        }
    }

    /** المسار المباشر: ورقة PDF تتبعت للطابعة المتسجلة. */
    private fun toPrinter(activity: Activity, html: String, config: PrinterConfig, jobName: String) {
        val page = Sheet.wrap(html, config)
        SheetPdf.render(activity, page, Sheet.page(config)) { file ->
            if (file == null) {
                Toast.makeText(activity, "مش قادر أجهّز الورقة. جرّب شاشة الموبايل.", Toast.LENGTH_LONG).show()
                return@render
            }
            if (config.transport == Transport.USB) {
                // **ما نمسحش الملف هنا**: `printOnUsb` بترجع فورًا وشاشة الطباعة بتقرا الملف
                // بعدين جوه `onWrite`. المسح مسؤولية `printOnUsb` بعد النسخ.
                SheetPdf.printOnUsb(activity, file, jobName, Sheet.page(config))
                return@render
            }
            Thread({
                val pdf = try {
                    file.readBytes()
                } catch (e: Throwable) {
                    ByteArray(0)
                }
                val result = if (pdf.isEmpty()) {
                    IppClient.Sent(false, "الورقة ما اتجهزتش")
                } else {
                    IppClient.send(config.host, config.port, pdf, jobName)
                }
                try {
                    file.delete()
                } catch (ignored: Throwable) {
                }
                activity.runOnUiThread {
                    val toast = SheetPrintCopy.toastFor(result)
                    if (toast != null) {
                        // **«اتطبعت ✓» بس لما الطابعة تأكّد** (IPP). إرسال خام بياخد رسالته الأمينة.
                        Toast.makeText(
                            activity,
                            toast,
                            if (SheetPrintCopy.needsReading(result)) Toast.LENGTH_LONG else Toast.LENGTH_SHORT,
                        ).show()
                    } else {
                        Tokens.dialog(activity)
                            .setTitle("الطباعة ما تمتش")
                            .setMessage(result.message)
                            .setNegativeButton("شاشة الموبايل") { _, _ -> phonePrint(activity, html, jobName) }
                            .setPositiveButton("قفل", null)
                            .show()
                    }
                }
            }, "almandoub-sheet").start()
        }
    }
}
