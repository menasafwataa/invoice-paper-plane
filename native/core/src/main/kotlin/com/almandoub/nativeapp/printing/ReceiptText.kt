package com.almandoub.nativeapp.printing

/**
 * **الإيصال كنص على صفحة الحروف** (CP864) — أسرع وأصغر بكتير من الصورة.
 *
 * القيد الحقيقي: الصفحة دي مش بتشيل أشكال الحروف العربية الموصولة، ولا فيها أ · إ · ئ. فلو الورقة
 * فيها عربي، الوضع ده بيرجّع [Result.unsupported] وبيسيب الطباعة تروح على الصورة — إلا لو المندوب
 * قال إن طابعته بتوصل الحروف بنفسها ([arabicOk]).
 */
object ReceiptText {

    data class Result(val bytes: ByteArray, val unsupported: String? = null)

    fun render(
        doc: ReceiptDoc,
        width: PaperWidth,
        copies: Int,
        arabicOk: Boolean = false,
    ): Result {
        if (!arabicOk && doc.hasArabic()) {
            return Result(
                ByteArray(0),
                "صفحة الحروف (CP864) مش بتوصل العربي — الورقة دي فيها عربي، فهتطلع صورة.",
            )
        }
        val out = java.io.ByteArrayOutputStream()
        try {
            out.write(EscPos.init())
            out.write(EscPos.codePage(EscPos.CODE_PAGE_864))
            writeAll(out, doc, width, copies)
        } catch (e: IllegalArgumentException) {
            // حرف زي أ · إ · ئ مش موجود في الصفحة: بنرجع صورة بدل ما الطباعة تفشل
            return Result(ByteArray(0), e.message ?: "الورقة فيها حرف مش موجود في صفحة الحروف — هتطلع صورة.")
        }
        return Result(out.toByteArray())
    }

    private fun writeAll(out: java.io.ByteArrayOutputStream, doc: ReceiptDoc, width: PaperWidth, copies: Int) {
        for (copy in 0 until copies.coerceIn(1, 5)) {
            for (block in doc.blocks) {
                when (block) {
                    is ReceiptDoc.Block.Logo -> Unit // الصورة مش بتطلع في وضع النص
                    is ReceiptDoc.Block.Title -> write(out, block.text, width.cols, EscPos.Align.CENTER, true)
                    is ReceiptDoc.Block.Meta -> write(out, block.text, width.cols, EscPos.Align.CENTER, false)
                    is ReceiptDoc.Block.Line -> write(out, block.text, width.cols, EscPos.Align.LEFT, block.bold)
                    is ReceiptDoc.Block.Kv -> write(out, block.label + ": " + block.value, width.cols, EscPos.Align.LEFT, block.bold)
                    is ReceiptDoc.Block.Item -> {
                        write(out, block.name, width.cols, EscPos.Align.LEFT, false)
                        write(out, "  " + block.qty + " x " + block.price + " = " + block.total, width.cols, EscPos.Align.LEFT, false)
                    }
                    is ReceiptDoc.Block.Movement -> {
                        val head = listOf(block.date, block.label, block.number).filter { it.isNotBlank() }.joinToString(" ")
                        write(out, head, width.cols, EscPos.Align.LEFT, false)
                        write(out, "  " + block.amount + "   " + block.balance, width.cols, EscPos.Align.LEFT, false)
                    }
                    is ReceiptDoc.Block.Rule -> write(out, "-".repeat(width.cols), width.cols, EscPos.Align.LEFT, false)
                    is ReceiptDoc.Block.Space -> out.write(EscPos.feed(block.lines))
                    is ReceiptDoc.Block.Cut -> {
                        out.write(EscPos.feed(4))
                        out.write(EscPos.cut())
                    }
                }
            }
        }
    }

    private fun write(
        out: java.io.ByteArrayOutputStream,
        text: String,
        cols: Int,
        align: EscPos.Align,
        bold: Boolean,
    ) {
        out.write(EscPos.align(align))
        out.write(EscPos.bold(bold))
        for (line in wrap(text, cols)) {
            val bytes = Cp864.encode(line)
                ?: throw IllegalArgumentException("حرف مش موجود في صفحة الحروف: $line")
            out.write(bytes)
            out.write('\n'.code)
        }
        out.write(EscPos.bold(false))
    }

    /** تقسيم السطر على عرض الورقة بالكلمات — والكلمة الأطول من السطر بتتقسم بالحرف. */
    fun wrap(text: String, cols: Int): List<String> {
        val clean = text.replace("\r", " ").replace("\n", " ").trim()
        if (clean.isEmpty()) return listOf("")
        val out = ArrayList<String>()
        val line = StringBuilder()
        for (word in clean.split(' ').filter { it.isNotEmpty() }) {
            var w = word
            while (w.length > cols) {
                if (line.isNotEmpty()) {
                    out.add(line.toString())
                    line.setLength(0)
                }
                out.add(w.substring(0, cols))
                w = w.substring(cols)
            }
            if (line.isEmpty()) {
                line.append(w)
            } else if (line.length + 1 + w.length <= cols) {
                line.append(' ').append(w)
            } else {
                out.add(line.toString())
                line.setLength(0)
                line.append(w)
            }
        }
        if (line.isNotEmpty()) out.add(line.toString())
        return out
    }
}
