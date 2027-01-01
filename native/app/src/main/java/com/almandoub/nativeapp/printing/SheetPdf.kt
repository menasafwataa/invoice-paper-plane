package com.almandoub.nativeapp.printing

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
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
 * **حد الصفحة عند سطر أبيض** (من يناير ٢٠٢٧): زمان الصفحة كانت بتتقطع عند رقم ثابت من فوق،
 * فأي سطر يقع على الحد كان بيتقطع نصين — سطر بند أو سطر كشف أو سطر رصيد. دلوقتي قبل ما نقطع
 * بنبص على آخر سطر أبيض حوالين الحد (قبلُه وبعدُه) ونقطع هناك، فالسطر بيفضل كامل في صفحة واحدة.
 * لو مفيش أي سطر أبيض في المدى (صورة أو جدول مليان) بنرجع للحد القديم — يعني ما بنخسّرش صفحة.
 *
 * بعد كده الملف بيتبعت للطابعة على الشبكة (IPP) أو بيروح لشاشة الطباعة لو الطابعة USB.
 */
object SheetPdf {

    /** عرض التنسيق الداخلي بالبكسل — بيتحوّل لنقاط الورقة بالتناسب. */
    private const val LAYOUT_WIDTH_PX = 1000

    /** أقصى مسافة قبل حد الصفحة بنبص فيها على سطر أبيض (١/١٠ من الصفحة). */
    private const val SLACK_BEFORE = 10

    /** أقصى مسافة بعد حد الصفحة (١/٥ من الصفحة) — صفحة أطول شوية أحسن من سطر مقطوع. */
    private const val SLACK_AFTER = 5

    /** أقل من كده يعتبر أبيض — الورقة بتترسم أبيض، والحد بيسيب مجال للتنقيط. */
    private const val WHITE_LEVEL = 250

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
            // **القطع عند سطر أبيض** — مش عند رقم ثابت، وإلا السطر اللي على الحد بيتقطع نصين.
            val breakY = nextBreak(view, drawn, pageHeightPx, contentHeightPx)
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
            drawn = breakY
        }
        FileOutputStream(file).use { document.writeTo(it) }
        document.close()
    }

    /**
     * **حد الصفحة الجاية**: آخر سطر أبيض حوالين الحد الطبيعي، وإلا الحد الطبيعي نفسه.
     *
     * المدى اللي بنبص فيه: من (الحد - ١/١٠ صفحة) لـ(الحد + ١/٥ صفحة). القطع عند سطر أبيض معناه
     * إن مفيش حرف بيتقطع، والسطر اللي بعده بيبدأ الصفحة الجديدة كامل.
     */
    private fun nextBreak(view: WebView, top: Int, pageHeightPx: Int, contentHeightPx: Int): Int =
        nextBreak(top, pageHeightPx, contentHeightPx) { from, to -> scanStrip(view, from, to) }

    /** آخر سطر أبيض في الشريحة — الرسم والقراءة، وأي فشل معناه «مفيش سطر أبيض» (الحد القديم). */
    private fun scanStrip(view: WebView, from: Int, to: Int): Int {
        val strip = try {
            renderStrip(view, from, to)
        } catch (e: Throwable) {
            return -1
        }
        return try {
            lastBlankRow(strip, 0, strip.height)
        } catch (e: Throwable) {
            -1
        } finally {
            strip.recycle()
        }
    }

    /**
     * **قرار حد الصفحة** من غير أي رسم: [lastBlank] بيدوّر على آخر سطر أبيض في المدى اللي بنديهوله
     * (بإحداثيات الورقة) ويرجّع -1 لو مفيش.
     */
    internal fun nextBreak(
        top: Int,
        pageHeightPx: Int,
        contentHeightPx: Int,
        lastBlank: (from: Int, to: Int) -> Int,
    ): Int {
        val nominal = top + pageHeightPx
        if (nominal >= contentHeightPx) return contentHeightPx
        val from = Math.max(top + 1, nominal - pageHeightPx / SLACK_BEFORE)
        val to = Math.min(contentHeightPx, nominal + pageHeightPx / SLACK_AFTER)
        if (to <= from) return nominal
        val blank = lastBlank(from, to)
        val candidate = if (blank >= 0) blank else nominal
        return if (candidate > top) candidate else nominal
    }

    /** شريحة من الورقة (من [from] لـ[to]) على أبيض — بتتقري سطر سطر عشان نلاقي مكان القطع. */
    private fun renderStrip(view: WebView, from: Int, to: Int): Bitmap {
        val height = (to - from).coerceAtLeast(1)
        val bitmap = Bitmap.createBitmap(LAYOUT_WIDTH_PX, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.WHITE)
        canvas.translate(0f, -from.toFloat())
        view.draw(canvas)
        return bitmap
    }

    /**
     * **آخر سطر أبيض** في المدى `[from, to)` — نقطة قطع آمنة، أو -1 لو مفيش سطر فاضي خالص.
     *
     * السطر بيعتبر أبيض لو كل نقطة فيه فاتحة (فوق [WHITE_LEVEL]) — يعني مسافة بين سطرين أو
     * بين صفين في الجدول، مش نص.
     */
    internal fun lastBlankRow(bitmap: Bitmap, from: Int, to: Int): Int {
        val width = bitmap.width
        if (width <= 0 || bitmap.height <= 0) return -1
        val start = from.coerceIn(0, bitmap.height - 1)
        val end = to.coerceIn(start + 1, bitmap.height)
        val row = IntArray(width)
        for (y in end - 1 downTo start) {
            bitmap.getPixels(row, 0, width, 0, y, width, 1)
            var blank = true
            for (x in 0 until width) {
                val c = row[x]
                val r = (c shr 16) and 0xFF
                val g = (c shr 8) and 0xFF
                val b = c and 0xFF
                if (r < WHITE_LEVEL || g < WHITE_LEVEL || b < WHITE_LEVEL) {
                    blank = false
                    break
                }
            }
            if (blank) return y
        }
        return -1
    }

    /** مسح ملف مؤقت من غير ما نوقع الطباعة لو فشل. */
    private fun deleteQuietly(file: File) {
        try {
            file.delete()
        } catch (ignored: Throwable) {
        }
    }

    /**
     * **طباعة على USB بشاشة أندرويد** — الطابعة الموصولة بالكابل بتظهر في شاشة الطباعة، والمندوب
     * بيختارها مرة. الـPDF اللي اتولد فوق هو اللي بيتبعت زي ما هو.
     */
    fun printOnUsb(context: Context, file: File, jobName: String, page: SheetPage) {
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

            /**
             * **هنا بس الملف بيتشال**: `onFinish` هي آخر نداء في عمر الشغل. المسح بعد
             * `manager.print` كان بيكسر الطباعة كلها (القراءة بتحصل بعدين)، والمسح جوه `onWrite`
             * كان بيكسرها تاني لو المستخدم غيّر المقاس في شاشة الطباعة (النظام بينادي `onWrite`
             * تاني وبيقى الملف اتشال خلاص).
             */
            override fun onFinish() {
                deleteQuietly(file)
            }
        }
        // **مقاس الورق من البروفايل** — قبل كده كان ISO_A4 ثابت، فمندوب ظابط A5 كان بيطبع
        // A5 على الشبكة وA4 على الكابل. الهامش كمان من البروفايل.
        val media = PrintAttributes.MediaSize(
            "almandoub-sheet",
            "almandoub-sheet",
            page.widthPt * 1000 / 72,
            page.heightPt * 1000 / 72,
        )
        val margin = page.marginPt * 1000 / 72
        manager.print(
            jobName,
            adapter,
            PrintAttributes.Builder()
                .setMediaSize(media)
                .setMinMargins(PrintAttributes.Margins(margin, margin, margin, margin))
                .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
                .build(),
        )
    }
}
