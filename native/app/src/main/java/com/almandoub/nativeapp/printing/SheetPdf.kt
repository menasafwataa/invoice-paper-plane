package com.almandoub.nativeapp.printing

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.graphics.pdf.PdfDocument
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import android.view.View
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException

/**
 * **ورقة A4 كـPDF على التليفون** — بنفس HTML اللي البرنامج بيطبعه من الأول (`Paper.printHtml` ·
 * `statementHtml` · `voucherHtml`)، فالسطور والأرقام واللوجو ما بيتغيّروش حرف.
 *
 * الطريقة: الورقة بتتحمّل في WebView مخفي، وبعد ما تخلص بنرسمها على صفحات PDF بمقاس البروفايل
 * (A4/A5 · طولي/عرضي · الهامش). مفيش أي خدمة برّه التليفون، ومفيش إنترنت.
 *
 * بعد كده الملف بيتبعت للطابعة على الشبكة (IPP) أو بيروح لشاشة الطباعة لو الطابعة USB.
 */
object SheetPdf {

    /** عرض التنسيق الداخلي بالبكسل — بيتحوّل لنقاط الورقة بالتناسب. */
    private const val LAYOUT_WIDTH_PX = 1000

    /** يحوّل الورقة لـPDF في ملف مؤقت. لازم يتنادى من الخيط الرئيسي (WebView). */
    fun render(activity: Activity, html: String, page: SheetPage, onDone: (File?) -> Unit) {
        val web = WebView(activity)
        web.setLayerType(View.LAYER_TYPE_SOFTWARE, null)
        web.settings.javaScriptEnabled = false
        web.settings.blockNetworkLoads = true
        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                try {
                    val file = File(activity.cacheDir, "almandoub-sheet-" + System.currentTimeMillis() + ".pdf")
                    writePdf(view, page, file)
                    onDone(if (file.length() > 0) file else null)
                } catch (e: Throwable) {
                    onDone(null)
                }
            }
        }
        try {
            web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
        } catch (e: Throwable) {
            onDone(null)
        }
    }

    private fun writePdf(view: WebView, page: SheetPage, file: File) {
        view.measure(
            View.MeasureSpec.makeMeasureSpec(LAYOUT_WIDTH_PX, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
        )
        val contentHeightPx = view.measuredHeight.coerceAtLeast(1)
        view.layout(0, 0, LAYOUT_WIDTH_PX, contentHeightPx)

        val scale = page.contentWidthPt.toFloat() / LAYOUT_WIDTH_PX
        val pageHeightPx = (page.contentHeightPt / scale).toInt().coerceAtLeast(1)

        val document = PdfDocument()
        var drawn = 0
        var index = 0
        while (drawn < contentHeightPx) {
            val info = PdfDocument.PageInfo.Builder(page.widthPt, page.heightPt, ++index).create()
            val pdfPage = document.startPage(info)
            val canvas = pdfPage.canvas
            canvas.drawColor(Color.WHITE)
            canvas.save()
            canvas.translate(page.marginPt.toFloat(), page.marginPt.toFloat())
            canvas.clipRect(0f, 0f, page.contentWidthPt.toFloat(), page.contentHeightPt.toFloat())
            canvas.scale(scale, scale)
            canvas.translate(0f, -drawn.toFloat())
            view.draw(canvas)
            canvas.restore()
            document.finishPage(pdfPage)
            drawn += pageHeightPx
        }
        FileOutputStream(file).use { document.writeTo(it) }
        document.close()
    }

    /**
     * **طباعة على USB بشاشة أندرويد** — الطابعة الموصولة بالكابل بتظهر في شاشة الطباعة، والمندوب
     * بيختارها مرة. الـPDF اللي اتولد فوق هو اللي بيتبعت زي ما هو.
     */
    fun printOnUsb(context: Context, file: File, jobName: String) {
        val manager = context.getSystemService(Context.PRINT_SERVICE) as? PrintManager ?: return
        val adapter = object : PrintDocumentAdapter() {
            override fun onLayout(
                oldAttributes: PrintAttributes?,
                newAttributes: PrintAttributes?,
                cancellationSignal: CancellationSignal?,
                callback: LayoutResultCallback,
                extras: Bundle?,
            ) {
                if (cancellationSignal?.isCanceled == true) {
                    callback.onLayoutCancelled()
                    return
                }
                val info = PrintDocumentInfo.Builder(jobName)
                    .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                    .build()
                callback.onLayoutFinished(info, true)
            }

            override fun onWrite(
                pages: Array<out PageRange>?,
                destination: ParcelFileDescriptor,
                cancellationSignal: CancellationSignal?,
                callback: WriteResultCallback,
            ) {
                try {
                    FileInputStream(file).use { input ->
                        ParcelFileDescriptor.AutoCloseOutputStream(destination).use { output ->
                            input.copyTo(output)
                        }
                    }
                    callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
                } catch (e: IOException) {
                    callback.onWriteFailed(e.message)
                }
            }
        }
        manager.print(
            jobName,
            adapter,
            PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build(),
        )
    }
}
