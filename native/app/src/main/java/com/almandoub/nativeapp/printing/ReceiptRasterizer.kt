package com.almandoub.nativeapp.printing

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import com.almandoub.nativeapp.Fonts

/**
 * **رسم الإيصال على التليفون** — الورقة بتترسم بالخط العربي (القاهرة) والاتجاه من اليمين لليسار،
 * وبتتحوّل نقط سودا/بيضا، والطابعة بتستقبل النقط.
 *
 * ده المسار اللي بيخلي العربي يطلع **موصول وكامل** على أي طابعة حرارية، مهما كانت صفحة حروفها.
 * كل الرسم بيحصل بره الخيط الرئيسي (في `PrintService`)، والصفحة بتتقسم لو طويلة عشان الذاكرة.
 */
class ReceiptRasterizer(
    private val context: Context,
    private val logo: Bitmap? = null,
) : Rasterizer {

    /** أقصى ارتفاع صفحة واحدة بالـdots — كشف حساب طويل بيتقسم صفحات. */
    private val maxPageRows = 3000

    override fun render(doc: ReceiptDoc, dots: Int): List<RasterImage> {
        val style = Style(context, dots)
        val pages = ArrayList<List<ReceiptDoc.Block>>()
        var current = ArrayList<ReceiptDoc.Block>()
        var used = 0
        for (block in doc.blocks) {
            val h = heightOf(block, style, dots)
            if (h > 0 && used + h > maxPageRows && current.isNotEmpty()) {
                pages.add(current)
                current = ArrayList()
                used = 0
            }
            current.add(block)
            used += h
        }
        if (current.isNotEmpty()) pages.add(current)
        return pages.map { drawPage(it, style, dots) }
    }

    private fun drawPage(blocks: List<ReceiptDoc.Block>, style: Style, dots: Int): RasterImage {
        val w = dots
        val heights = blocks.map { heightOf(it, style, w) }
        val total = heights.sum().coerceAtLeast(1)
        val bitmap = Bitmap.createBitmap(w, total, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.WHITE)
        var y = 0
        for (i in blocks.indices) {
            drawBlock(canvas, blocks[i], style, w, y)
            y += heights[i]
        }
        val out = toRaster(bitmap)
        bitmap.recycle()
        return out
    }

    private fun heightOf(block: ReceiptDoc.Block, style: Style, w: Int): Int {
        val gap = style.gap
        return when (block) {
            is ReceiptDoc.Block.Logo -> logoHeight(style, w) + if (logo == null) 0 else gap
            is ReceiptDoc.Block.Title -> paragraph(block.text, style.title, w, Layout.Alignment.ALIGN_CENTER).height + gap
            is ReceiptDoc.Block.Meta -> paragraph(block.text, style.meta, w, Layout.Alignment.ALIGN_CENTER).height + gap / 2
            is ReceiptDoc.Block.Line ->
                paragraph(block.text, if (block.bold) style.bold else style.body, w, Layout.Alignment.ALIGN_NORMAL).height + gap
            is ReceiptDoc.Block.Kv -> {
                val labelW = (w - style.bold.measureText(block.value).toInt() - gap).coerceAtLeast(w / 3)
                val labelH = paragraph(block.label, style.body, labelW, Layout.Alignment.ALIGN_NORMAL).height
                maxOf(labelH, style.lineHeight(style.body)) + gap
            }
            is ReceiptDoc.Block.Item -> {
                val nameW = (w - style.bold.measureText(block.total).toInt() - gap).coerceAtLeast(w / 3)
                paragraph(block.name, style.body, nameW, Layout.Alignment.ALIGN_NORMAL).height +
                    style.lineHeight(style.small) + gap / 2
            }
            is ReceiptDoc.Block.Movement ->
                style.lineHeight(style.body) + style.lineHeight(style.small) + gap / 2
            is ReceiptDoc.Block.Rule -> gap + 2 + gap / 2
            is ReceiptDoc.Block.Frame -> block.heightDots.coerceIn(20, 600) + gap
            is ReceiptDoc.Block.Space -> (block.lines.coerceAtLeast(0) * style.lineHeight(style.body))
            is ReceiptDoc.Block.Cut -> 0
        }
    }

    private fun drawBlock(canvas: Canvas, block: ReceiptDoc.Block, style: Style, w: Int, y: Int) {
        val gap = style.gap
        when (block) {
            is ReceiptDoc.Block.Logo -> {
                val bmp = logo ?: return
                val h = logoHeight(style, w)
                if (h <= 0) return
                val box = LogoFit.size(bmp.width, bmp.height, w, style.maxLogoHeight)
                val scaledW = box.width
                val scaled = Bitmap.createScaledBitmap(bmp, scaledW, h, true)
                canvas.drawBitmap(scaled, ((w - scaledW) / 2).toFloat(), y.toFloat(), null)
                if (scaled !== bmp) scaled.recycle()
            }
            is ReceiptDoc.Block.Title -> drawLayout(canvas, paragraph(block.text, style.title, w, Layout.Alignment.ALIGN_CENTER), y)
            is ReceiptDoc.Block.Meta -> drawLayout(canvas, paragraph(block.text, style.meta, w, Layout.Alignment.ALIGN_CENTER), y)
            is ReceiptDoc.Block.Line ->
                drawLayout(canvas, paragraph(block.text, if (block.bold) style.bold else style.body, w, Layout.Alignment.ALIGN_NORMAL), y)
            is ReceiptDoc.Block.Kv -> {
                val labelW = (w - style.bold.measureText(block.value).toInt() - gap).coerceAtLeast(w / 3)
                drawLayout(canvas, paragraph(block.label, style.body, labelW, Layout.Alignment.ALIGN_NORMAL), y)
                drawLeft(canvas, block.value, style.bold, y)
            }
            is ReceiptDoc.Block.Item -> {
                val nameW = (w - style.bold.measureText(block.total).toInt() - gap).coerceAtLeast(w / 3)
                val name = paragraph(block.name, style.body, nameW, Layout.Alignment.ALIGN_NORMAL)
                drawLayout(canvas, name, y)
                drawLeft(canvas, block.total, style.bold, y)
                val sub = block.qty + " × " + block.price
                drawLayout(
                    canvas,
                    paragraph(sub, style.small, w, Layout.Alignment.ALIGN_NORMAL),
                    y + name.height,
                )
            }
            is ReceiptDoc.Block.Movement -> {
                val head = listOf(block.date, block.label, block.number).filter { it.isNotBlank() }.joinToString(" ")
                val layout = paragraph(head, style.body, w, Layout.Alignment.ALIGN_NORMAL)
                drawLayout(canvas, layout, y)
                val next = y + layout.height
                drawLeft(canvas, block.amount, style.small, next)
                drawRight(canvas, block.balance, style.small, next)
            }
            is ReceiptDoc.Block.Rule -> {
                val lineY = (y + gap).toFloat()
                var x = 0f
                val dash = if (block.dashed) style.dash else w.toFloat()
                while (x < w) {
                    canvas.drawLine(x, lineY, minOf(x + dash, w.toFloat()), lineY, style.rule)
                    x += dash + if (block.dashed) style.space else 0f
                }
            }
            is ReceiptDoc.Block.Frame -> drawFrame(canvas, block.heightDots.coerceIn(20, 600), w, y, style)
            is ReceiptDoc.Block.Space -> Unit
            is ReceiptDoc.Block.Cut -> Unit
        }
    }

    /** مربع التشخيص: إطار بعرض الورقة — بيبان منه لو العرض مقطوع أو الورقة مقلوبة. */
    private fun drawFrame(canvas: Canvas, height: Int, w: Int, y: Int, style: Style) {
        val top = y.toFloat() + 1f
        val bottom = (y + height).toFloat() - 1f
        canvas.drawRect(1f, top, w.toFloat() - 1f, bottom, style.rule)
    }

    private fun drawLayout(canvas: Canvas, layout: StaticLayout, y: Int) {
        canvas.save()
        canvas.translate(0f, y.toFloat())
        layout.draw(canvas)
        canvas.restore()
    }

    private fun drawLeft(canvas: Canvas, text: String, paint: TextPaint, y: Int) {
        if (text.isBlank()) return
        val old = paint.textAlign
        paint.textAlign = Paint.Align.LEFT
        canvas.drawText(text, 0f, y + -paint.fontMetrics.ascent, paint)
        paint.textAlign = old
    }

    private fun drawRight(canvas: Canvas, text: String, paint: TextPaint, y: Int) {
        if (text.isBlank()) return
        val old = paint.textAlign
        paint.textAlign = Paint.Align.RIGHT
        canvas.drawText(text, canvas.width.toFloat(), y + -paint.fontMetrics.ascent, paint)
        paint.textAlign = old
    }

    private fun logoHeight(style: Style, w: Int): Int {
        val bmp = logo ?: return 0
        return LogoFit.size(bmp.width, bmp.height, w, style.maxLogoHeight).height
    }

    private fun paragraph(text: String, paint: TextPaint, width: Int, align: Layout.Alignment): StaticLayout =
        StaticLayout.Builder.obtain(text, 0, text.length, paint, width.coerceAtLeast(1))
            .setAlignment(align)
            .setTextDirection(TextDirectionHeuristics.RTL)
            .setIncludePad(false)
            .setLineSpacing(0f, 1f)
            .build()

    private fun toRaster(bitmap: Bitmap): RasterImage {
        val w = bitmap.width
        val h = bitmap.height
        val pixels = IntArray(w * h)
        bitmap.getPixels(pixels, 0, w, 0, 0, w, h)
        return RasterImage.fromPixels(w, h) { x, y ->
            val p = pixels[y * w + x]
            val a = (p ushr 24) and 0xFF
            if (a < 128) {
                false
            } else {
                val r = (p ushr 16) and 0xFF
                val g = (p ushr 8) and 0xFF
                val b = p and 0xFF
                (r * 299 + g * 587 + b * 114) / 1000 < 160
            }
        }
    }

    private class Style(context: Context, dots: Int) {
        val narrow = dots <= 384
        val body = paint(context, 400, if (narrow) 18f else 22f)
        val bold = paint(context, 800, if (narrow) 18f else 22f)
        val title = paint(context, 900, if (narrow) 24f else 30f)
        val meta = paint(context, 400, if (narrow) 15f else 18f)
        val small = paint(context, 400, if (narrow) 13f else 16f)
        val gap = if (narrow) 6 else 8
        val maxLogoHeight = if (narrow) 120 else 160
        val dash = if (narrow) 4f else 5f
        val space = if (narrow) 3f else 4f
        val rule = Paint().apply {
            isAntiAlias = false
            color = Color.BLACK
            strokeWidth = if (narrow) 1f else 2f
            style = Paint.Style.STROKE
        }

        fun lineHeight(paint: TextPaint): Int {
            val fm = paint.fontMetrics
            return (fm.descent - fm.ascent).toInt().coerceAtLeast(1)
        }

        private fun paint(context: Context, weight: Int, size: Float): TextPaint =
            TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                typeface = Fonts.weight(context, weight)
                textSize = size
                color = Color.BLACK
                isSubpixelText = true
            }
    }
}
